import { posix } from "node:path";

import { HOSTED_PREVIEW_MS, type LogLine, type PreviewStatus } from "@delegate/studio";

import { redactSecrets } from "../redact";
import { SandboxUnavailableError, type Sandbox, type SandboxProvider } from "../sandbox/types";
import type { SourceFile } from "./bundle";

export const PREVIEW_LOG_BYTES = 64 * 1024;
export const PREVIEW_LOG_LINES = 300;
const PROBE_TIMEOUT_MS = 10_000;
const LAUNCH_TIMEOUT_MS = 15_000;
const LAUNCHER = "studio-preview-launch.mjs";
const OUT_FILE = "studio-preview.out";
const ERR_FILE = "studio-preview.err";
const PID_FILE = "studio-preview.pid";

export interface PreviewCommand {
  cmd: string;
  args: readonly string[];
  timeoutMs: number;
}

export interface LivePreviewPlan {
  files: readonly SourceFile[];
  setup: readonly (PreviewCommand & { step: "install" | "build" })[];
  start: Omit<PreviewCommand, "timeoutMs">;
  port: number;
  env: Readonly<Record<string, string>>;
  allowHosts: readonly string[];
}

export interface LivePreviewStarted {
  status: Extract<PreviewStatus, "running" | "failed">;
  sandboxId: string;
  url: string | null;
  error: string | null;
  logs: LogLine[];
}

export interface PreviewDeps {
  sleep?: (ms: number) => Promise<void>;
  readyAttempts?: number;
  readyIntervalMs?: number;
}

const LAUNCHER_SOURCE = `import { spawn } from "node:child_process";
import { openSync, writeFileSync } from "node:fs";

const command = JSON.parse(process.env.STUDIO_PREVIEW_COMMAND ?? "[]");
const out = openSync(process.env.STUDIO_PREVIEW_OUT, "a");
const err = openSync(process.env.STUDIO_PREVIEW_ERR, "a");
const env = { ...process.env, NODE_ENV: "production" };
for (const key of ["STUDIO_PREVIEW_COMMAND", "STUDIO_PREVIEW_OUT", "STUDIO_PREVIEW_ERR", "STUDIO_PREVIEW_PID"]) delete env[key];
const child = spawn(command[0], command.slice(1), { cwd: process.cwd(), detached: true, stdio: ["ignore", out, err], env });
writeFileSync(process.env.STUDIO_PREVIEW_PID, String(child.pid));
child.unref();
`;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function linesOf(text: string, stream: LogLine["stream"], secrets: readonly string[]): LogLine[] {
  return redactSecrets(text, secrets)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => ({ at: null, stream, text: line.slice(0, 2_000) }));
}

async function readTail(sandbox: Sandbox, name: string): Promise<string> {
  const bytes = await sandbox.readFile(posix.join(sandbox.workdir, name), 4 * 1024 * 1024);
  if (bytes === null) return "";
  const text = new TextDecoder().decode(bytes);
  return text.length <= PREVIEW_LOG_BYTES ? text : text.slice(text.length - PREVIEW_LOG_BYTES);
}

export async function previewLogs(
  sandbox: Sandbox,
  secrets: readonly string[] = [],
): Promise<LogLine[]> {
  const [out, err] = await Promise.all([readTail(sandbox, OUT_FILE), readTail(sandbox, ERR_FILE)]);
  return [...linesOf(out, "stdout", secrets), ...linesOf(err, "stderr", secrets)].slice(
    -PREVIEW_LOG_LINES,
  );
}

async function probe(sandbox: Sandbox, port: number): Promise<boolean> {
  const result = await sandbox.exec({
    cmd: "node",
    args: [
      "-e",
      `fetch("http://127.0.0.1:${String(port)}/").then((r)=>process.exit(r.status<500?0:1),()=>process.exit(1))`,
    ],
    in: "workdir",
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  return result.exitCode === 0;
}

async function processAlive(sandbox: Sandbox): Promise<boolean> {
  const pid = await sandbox.readFile(posix.join(sandbox.workdir, PID_FILE), 32);
  const value = pid === null ? "" : new TextDecoder().decode(pid).trim();
  if (!/^\d{1,10}$/.test(value)) return false;
  const result = await sandbox.exec({
    cmd: "node",
    args: ["-e", `try{process.kill(${value},0);process.exit(0)}catch{process.exit(1)}`],
    in: "workdir",
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  return result.exitCode === 0;
}

async function writeFiles(sandbox: Sandbox, files: readonly SourceFile[]): Promise<void> {
  const dirs = [
    ...new Set(
      files
        .map((file) => posix.dirname(file.path))
        .filter((dir) => dir !== ".")
        .map((dir) => posix.join(sandbox.repoDir, dir)),
    ),
  ];
  await sandbox.exec({
    cmd: "mkdir",
    args: ["-p", sandbox.repoDir, ...dirs],
    in: "workdir",
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  for (const file of files) {
    if (file.path.split("/").some((part) => part === ".." || part === "")) continue;
    await sandbox.writeFile(posix.join(sandbox.repoDir, file.path), file.bytes);
  }
}

function failed(sandbox: Sandbox, error: string, logs: LogLine[]): LivePreviewStarted {
  return { status: "failed", sandboxId: sandbox.id, url: null, error: error.slice(0, 500), logs };
}

export async function startLivePreview(
  sandboxes: SandboxProvider,
  plan: LivePreviewPlan,
  deps: PreviewDeps = {},
): Promise<LivePreviewStarted> {
  const sleep = deps.sleep ?? defaultSleep;
  const secrets = Object.values(plan.env);
  const sandbox = await sandboxes.create({ ports: [plan.port] });
  const setupLogs: LogLine[] = [];
  try {
    await writeFiles(sandbox, plan.files);
    if (plan.setup.length > 0) await sandbox.setNetwork("work");
    for (const command of plan.setup) {
      const result = await sandbox.exec({
        cmd: command.cmd,
        args: [...command.args],
        timeoutMs: command.timeoutMs,
        env: plan.env,
      });
      setupLogs.push({
        at: null,
        stream: "info",
        text: `$ ${command.cmd} ${command.args.join(" ")}`,
      });
      setupLogs.push(
        ...linesOf(result.stdout, "stdout", secrets).slice(-80),
        ...linesOf(result.stderr, "stderr", secrets).slice(-80),
      );
      if (result.exitCode !== 0 || result.timedOut) {
        await sandbox.close().catch(() => undefined);
        return failed(
          sandbox,
          result.timedOut
            ? `The ${command.step} step ran out of time.`
            : `The ${command.step} step failed with exit code ${String(result.exitCode)}.`,
          setupLogs.slice(-PREVIEW_LOG_LINES),
        );
      }
    }
    await sandbox.setNetwork("serve", plan.allowHosts);
    await sandbox.writeFile(
      posix.join(sandbox.workdir, LAUNCHER),
      new TextEncoder().encode(LAUNCHER_SOURCE),
    );
    const launched = await sandbox.exec({
      cmd: "node",
      args: [posix.join(sandbox.workdir, LAUNCHER)],
      timeoutMs: LAUNCH_TIMEOUT_MS,
      env: {
        ...plan.env,
        PORT: String(plan.port),
        STUDIO_PREVIEW_COMMAND: JSON.stringify([plan.start.cmd, ...plan.start.args]),
        STUDIO_PREVIEW_OUT: posix.join(sandbox.workdir, OUT_FILE),
        STUDIO_PREVIEW_ERR: posix.join(sandbox.workdir, ERR_FILE),
        STUDIO_PREVIEW_PID: posix.join(sandbox.workdir, PID_FILE),
      },
    });
    if (launched.exitCode !== 0) {
      await sandbox.close().catch(() => undefined);
      return failed(sandbox, "The server did not start.", [
        ...setupLogs,
        ...linesOf(launched.stderr, "stderr", secrets),
      ]);
    }
    const attempts = deps.readyAttempts ?? 60;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (await probe(sandbox, plan.port)) {
        await sandbox.extend(HOSTED_PREVIEW_MS).catch(() => undefined);
        return {
          status: "running",
          sandboxId: sandbox.id,
          url: sandbox.previewUrl?.(plan.port) ?? null,
          error: null,
          logs: [...setupLogs, ...(await previewLogs(sandbox, secrets))].slice(-PREVIEW_LOG_LINES),
        };
      }
      if (!(await processAlive(sandbox))) break;
      await sleep(deps.readyIntervalMs ?? 1_000);
    }
    const logs = [...setupLogs, ...(await previewLogs(sandbox, secrets))].slice(-PREVIEW_LOG_LINES);
    await stopSandboxServer(sandbox);
    await sandbox.close().catch(() => undefined);
    return failed(sandbox, "The server stopped before it answered on its port.", logs);
  } catch (error) {
    await sandbox.close().catch(() => undefined);
    if (error instanceof SandboxUnavailableError) throw error;
    throw new SandboxUnavailableError(
      `The preview sandbox failed: ${redactSecrets(error instanceof Error ? error.message : "unknown error", secrets).slice(0, 200)}`,
    );
  }
}

async function stopSandboxServer(sandbox: Sandbox): Promise<void> {
  const pid = await sandbox.readFile(posix.join(sandbox.workdir, PID_FILE), 32);
  const value = pid === null ? "" : new TextDecoder().decode(pid).trim();
  if (!/^\d{1,10}$/.test(value)) return;
  await sandbox
    .exec({
      cmd: "node",
      args: [
        "-e",
        `for (const target of [-${value}, ${value}]) { try { process.kill(target, "SIGKILL") } catch {} }`,
      ],
      in: "workdir",
      timeoutMs: PROBE_TIMEOUT_MS,
    })
    .catch(() => undefined);
}

export interface LivePreviewState {
  status: PreviewStatus;
  logs: LogLine[];
}

export async function livePreviewState(
  sandboxes: SandboxProvider,
  input: {
    sandboxId: string;
    port: number;
    expiresAt: Date;
    now: Date;
    secrets?: readonly string[];
  },
): Promise<LivePreviewState> {
  const sandbox = await sandboxes.attach(input.sandboxId).catch(() => null);
  if (sandbox === null) return { status: "stopped", logs: [] };
  if (input.now.getTime() >= input.expiresAt.getTime()) {
    const logs = await previewLogs(sandbox, input.secrets).catch(() => []);
    await stopSandboxServer(sandbox);
    await sandbox.close().catch(() => undefined);
    return { status: "stopped", logs };
  }
  const logs = await previewLogs(sandbox, input.secrets).catch(() => []);
  const alive = await processAlive(sandbox).catch(() => false);
  if (!alive) return { status: "failed", logs };
  return {
    status: (await probe(sandbox, input.port).catch(() => false)) ? "running" : "starting",
    logs,
  };
}

export async function stopLivePreview(
  sandboxes: SandboxProvider,
  sandboxId: string,
): Promise<void> {
  const sandbox = await sandboxes.attach(sandboxId).catch(() => null);
  if (sandbox === null) return;
  await stopSandboxServer(sandbox);
  await sandbox.close().catch(() => undefined);
}
