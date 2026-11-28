import { posix } from "node:path";

import {
  CODE_LIMITS,
  CODE_LIMITS_BYOK,
  CodeFileSchemaFor,
  SANDBOX_CPU,
  SANDBOX_INSTALL_COMMAND,
  SandboxJobReportSchema,
  cpuMsCharged,
  isWritableCodePath,
  type BuildFile,
  type CodePreview,
  type CodeSandboxJob,
  type CodeSandboxRunner,
  type Diagnostic,
  type SandboxJobReport,
  type SandboxJobStep,
  type SandboxStepReport,
  type TemplateCommand,
} from "@delegate/studio";
import { codeSourceHash, sha256Hex } from "@delegate/studio/node";

import { SandboxUnavailableError, type Sandbox, type SandboxProvider } from "../sandbox/types";
import { cleanOutput, parseDiagnostics } from "./diagnostics";
import { buildMediaType, checkStaticBuild } from "./guards";
import { type CodeTemplateCatalogue } from "./templates";

export const SERVER_PREVIEW_MS = 15 * 60_000;
const INSTALL_TIMEOUT_MS = 90_000;
const LIST_TIMEOUT_MS = 10_000;
const SERVER_READY_ATTEMPTS = 10;

export interface CodeSandboxRunnerOptions {
  templates: CodeTemplateCatalogue;
  now?: () => number;
  wallClockMs?: number;
}

interface LiveJob {
  sandbox: Sandbox;
  installed: boolean;
  serving: boolean;
  usedMs: number;
}

function tail(text: string): string {
  const clean = cleanOutput(text);
  return clean.length <= CODE_LIMITS.outputTailChars
    ? clean
    : clean.slice(clean.length - CODE_LIMITS.outputTailChars);
}

function diagnosticsFor(step: SandboxJobStep, output: string): Diagnostic[] {
  const source =
    step === "typecheck"
      ? "typescript"
      : step === "build"
        ? "build"
        : step === "test"
          ? "test"
          : null;
  return source === null ? [] : [...parseDiagnostics(source, output)];
}

function refusedReport(
  job: CodeSandboxJob,
  status: "refused" | "unavailable",
  refusal: SandboxJobReport["refusal"],
): SandboxJobReport {
  return SandboxJobReportSchema.parse({
    jobId: job.jobId,
    sourceHash: codeSourceHash(job.files),
    templateId: job.template.id,
    templateVersion: job.template.version,
    round: job.round,
    status,
    refusal,
    steps: [],
    cpuMsCharged: 0,
    preview: null,
  });
}

const JOB_FILE = CodeFileSchemaFor(CODE_LIMITS_BYOK);

export function createCodeSandboxRunner(
  sandboxes: SandboxProvider,
  options: CodeSandboxRunnerOptions,
): CodeSandboxRunner {
  const now = options.now ?? Date.now;
  const wallClockMs = options.wallClockMs ?? SANDBOX_CPU.jobWallClockMs;
  const live = new Map<string, LiveJob>();

  const close = async (jobId: string) => {
    const job = live.get(jobId);
    live.delete(jobId);
    await job?.sandbox.close().catch(() => undefined);
  };

  async function makeDirectories(sandbox: Sandbox, paths: readonly string[]) {
    const dirs = [
      ...new Set(
        paths
          .map((path) => posix.dirname(path))
          .filter((dir) => dir !== ".")
          .map((dir) => posix.join(sandbox.repoDir, dir)),
      ),
    ];
    await sandbox.exec({
      cmd: "mkdir",
      args: ["-p", sandbox.repoDir, ...dirs],
      in: "workdir",
      timeoutMs: LIST_TIMEOUT_MS,
    });
  }

  async function writeProject(sandbox: Sandbox, job: CodeSandboxJob, fresh: boolean) {
    await makeDirectories(sandbox, [
      ...(fresh ? options.templates.archive(job.template.id).map((file) => file.path) : []),
      ...job.files.map((file) => file.path),
    ]);
    if (fresh) {
      const archive = options.templates.archive(job.template.id);
      const manifest = options.templates.get(job.template.id);
      if (
        archive.length === 0 ||
        manifest?.version !== job.template.version ||
        manifest.lockfileSha256 !== job.template.lockfileSha256
      )
        throw new SandboxUnavailableError("The job's template is not the vetted template");
      for (const file of archive)
        await sandbox.writeFile(posix.join(sandbox.repoDir, file.path), file.bytes);
    }
    for (const file of job.files) {
      const parsed = JOB_FILE.safeParse(file);
      if (!parsed.success || !isWritableCodePath(job.template, file.path)) continue;
      if (sha256Hex(parsed.data.content) !== parsed.data.sha256) continue;
      await sandbox.writeFile(
        posix.join(sandbox.repoDir, parsed.data.path),
        new TextEncoder().encode(parsed.data.content),
      );
    }
  }

  async function step(
    sandbox: Sandbox,
    name: SandboxJobStep,
    command: Pick<TemplateCommand, "cmd" | "args" | "timeoutMs">,
    deadline: number,
  ): Promise<SandboxStepReport> {
    const remaining = deadline - now();
    if (remaining <= 0)
      return {
        step: name,
        exitCode: null,
        durationMs: 0,
        timedOut: true,
        outputTail: "Not run: the job reached its time limit.",
        diagnostics: [],
      };
    const result = await sandbox.exec({
      cmd: command.cmd,
      args: [...command.args],
      timeoutMs: Math.max(1_000, Math.min(command.timeoutMs, remaining)),
    });
    const output = `${result.stdout}\n${result.stderr}`;
    return {
      step: name,
      exitCode: result.exitCode,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      timedOut: result.timedOut,
      outputTail: tail(output),
      diagnostics: result.exitCode === 0 ? [] : diagnosticsFor(name, output),
    };
  }

  async function collectBuild(sandbox: Sandbox, dir: string): Promise<BuildFile[] | null> {
    const root = posix.join(sandbox.repoDir, dir);
    const listed = await sandbox.exec({
      cmd: "find",
      args: [root, "-type", "f"],
      in: "workdir",
      timeoutMs: LIST_TIMEOUT_MS,
    });
    if (listed.exitCode !== 0) return null;
    const paths = listed.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith(root))
      .map((line) => line.slice(root.length));
    if (paths.length > CODE_LIMITS.staticBuildFiles) return null;
    const files: BuildFile[] = [];
    let total = 0;
    for (const path of paths.sort()) {
      const bytes = await sandbox.readFile(
        posix.join(root, path),
        CODE_LIMITS.staticBuildBytes + 1,
      );
      if (bytes === null) return null;
      total += bytes.byteLength;
      if (total > CODE_LIMITS.staticBuildBytes) return null;
      files.push({
        path,
        mediaType: buildMediaType(path) ?? "application/octet-stream",
        bytes,
        sha256: sha256Hex(bytes),
      });
    }
    return files;
  }

  async function startServer(sandbox: Sandbox, job: CodeSandboxJob): Promise<CodePreview | null> {
    const output = job.template.output;
    if (output.kind !== "server" || sandbox.previewUrl === undefined) return null;
    const command = [output.start.cmd, ...output.start.args].join(" ");
    await sandbox.exec({
      cmd: "sh",
      args: ["-c", `nohup ${command} > /tmp/studio-server.log 2>&1 &`],
      timeoutMs: LIST_TIMEOUT_MS,
    });
    for (let attempt = 0; attempt < SERVER_READY_ATTEMPTS; attempt += 1) {
      const probe = await sandbox.exec({
        cmd: "node",
        args: [
          "-e",
          `fetch("http://127.0.0.1:${String(output.port)}/").then((r)=>process.exit(r.status<500?0:1),()=>process.exit(1))`,
        ],
        timeoutMs: LIST_TIMEOUT_MS,
      });
      if (probe.exitCode === 0) {
        const url = sandbox.previewUrl(output.port);
        if (!url.startsWith("https://")) return null;
        await sandbox.extend(SERVER_PREVIEW_MS);
        return {
          kind: "server",
          url,
          expiresAt: new Date(now() + SERVER_PREVIEW_MS).toISOString(),
        };
      }
    }
    return null;
  }

  return {
    async run(job) {
      if (job.smoke !== null && job.steps.includes("smoke"))
        return { report: refusedReport(job, "refused", "plan"), build: null };
      const started = now();
      let entry = live.get(job.jobId);
      const fresh = entry === undefined;
      try {
        if (entry === undefined) {
          const sandbox = await sandboxes.create(
            job.preview === "server" && job.template.output.kind === "server"
              ? { ports: [job.template.output.port] }
              : {},
          );
          entry = { sandbox, installed: false, serving: false, usedMs: 0 };
          live.set(job.jobId, entry);
        }
      } catch (error) {
        if (!(error instanceof SandboxUnavailableError)) throw error;
        return { report: refusedReport(job, "unavailable", "sandbox_unavailable"), build: null };
      }
      const sandbox = entry.sandbox;
      const budgetMs = Math.max(0, wallClockMs - entry.usedMs);
      const deadline = started + budgetMs;
      const steps: SandboxStepReport[] = [];
      let build: BuildFile[] | null = null;
      let preview: CodePreview | null = null;
      try {
        await writeProject(sandbox, job, fresh);
        if (!entry.installed) {
          await sandbox.setNetwork("work");
          const install = await step(
            sandbox,
            "install",
            {
              ...SANDBOX_INSTALL_COMMAND,
              args: [...SANDBOX_INSTALL_COMMAND.args],
              timeoutMs: INSTALL_TIMEOUT_MS,
            },
            deadline,
          );
          steps.push(install);
          await sandbox.setNetwork("offline");
          entry.installed = install.exitCode === 0;
        } else {
          await sandbox.setNetwork("offline");
        }
        if (entry.installed) {
          for (const name of ["typecheck", "build", "test"] as const) {
            if (!job.steps.includes(name)) continue;
            steps.push(await step(sandbox, name, job.template.commands[name], deadline));
          }
        }
        const built = steps.find((report) => report.step === "build")?.exitCode === 0;
        const output = job.template.output;
        if (built && output.kind === "static" && job.preview === "static") {
          const collected = await collectBuild(sandbox, output.dir);
          if (collected !== null && checkStaticBuild(collected).length === 0) {
            build = collected;
            preview = {
              kind: "static",
              buildHash: codeSourceHash(collected),
              files: collected.length,
              bytes: collected.reduce((sum, file) => sum + file.bytes.byteLength, 0),
            };
          }
        }
        const passed =
          entry.installed &&
          steps.length > 0 &&
          steps.every((report) => report.exitCode === 0 && !report.timedOut);
        if (passed && output.kind === "server" && job.preview === "server") {
          preview = await startServer(sandbox, job);
          entry.serving = preview !== null;
        }
        const report = SandboxJobReportSchema.parse({
          jobId: job.jobId,
          sourceHash: codeSourceHash(job.files),
          templateId: job.template.id,
          templateVersion: job.template.version,
          round: job.round,
          status: passed ? "passed" : "failed",
          refusal: null,
          steps,
          cpuMsCharged: cpuMsCharged(Math.min(now() - started, budgetMs)),
          preview,
        });
        entry.usedMs += Math.min(now() - started, budgetMs);
        if (passed && !entry.serving) await close(job.jobId);
        return { report, build };
      } catch (error) {
        await close(job.jobId);
        if (!(error instanceof SandboxUnavailableError)) throw error;
        return {
          report: SandboxJobReportSchema.parse({
            ...refusedReport(job, "unavailable", "sandbox_unavailable"),
            steps,
            cpuMsCharged: cpuMsCharged(Math.min(now() - started, budgetMs)),
          }),
          build: null,
        };
      }
    },
    stopPreview: close,
  };
}
