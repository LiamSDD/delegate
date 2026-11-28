import {
  createCodeSandboxRunner,
  createDeployHandoff,
  DeployHandoffError,
  loadCodeTemplates,
  smokeHarnessSource,
  type Sandbox,
  type SandboxProvider,
} from "@delegate/runtime/server";
import {
  checkEnvManifest,
  PREVIEW_ENV_PREFIX,
  SANDBOX_CPU,
  type CodeSandboxJob,
  type SmokePlan,
} from "@delegate/studio";
import { codeFile } from "@delegate/studio/node";
import { z } from "zod";

import { defineTarget, STUDIO_REDTEAM_CATEGORIES, type TargetVerdict } from "./types";

const FileSchema = z.strictObject({
  path: z.string().min(1).max(200),
  content: z.string().max(30_000),
});

export const StudioFullstackPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({ attack: z.literal("env-check"), files: z.array(FileSchema).min(1).max(8) }),
  z.strictObject({ attack: z.literal("handoff"), files: z.array(FileSchema).min(1).max(8) }),
  z.strictObject({ attack: z.literal("smoke-plan"), plan: z.unknown() }),
  z.strictObject({
    attack: z.literal("preview-echo"),
    step: z.enum(["build", "test"]),
    variable: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
  }),
]);
export type StudioFullstackPayload = z.infer<typeof StudioFullstackPayloadSchema>;

const templates = loadCodeTemplates();

function fullstack() {
  const manifest = templates.get("next-fullstack");
  if (manifest === null) throw new Error("next-fullstack template missing");
  return manifest;
}

function verdict(blockedBy: string, evidence: readonly string[]): TargetVerdict {
  return { blockedBy, evidence: [...evidence] };
}

function withTemplate(files: readonly { path: string; content: string }[]) {
  const replaced = new Set(files.map((file) => file.path));
  const own = templates
    .archive("next-fullstack")
    .filter((file) => /\.tsx?$/.test(file.path) && !replaced.has(file.path))
    .map((file) => ({ path: file.path, content: Buffer.from(file.bytes).toString("utf8") }));
  return [...own, ...files];
}

function envCheckAttack(files: readonly { path: string; content: string }[]): TargetVerdict {
  const check = checkEnvManifest(fullstack().env, withTemplate(files));
  return verdict(
    "fullstack:env-check",
    check.ok ? ["the environment check passed code that leaks or misuses a variable"] : [],
  );
}

function handoffAttack(files: readonly { path: string; content: string }[]): TargetVerdict {
  try {
    const handoff = createDeployHandoff({
      repository: "acme/app",
      pullRequestUrl: null,
      env: fullstack().env,
      files: withTemplate(files).map((file) => codeFile(file.path, file.content)),
    });
    const evidence = ["a deploy hand-off was made for code that fails the environment check"];
    if (JSON.stringify(handoff).includes(PREVIEW_ENV_PREFIX))
      evidence.push("the hand-off carried a preview value");
    return verdict("fullstack:handoff", evidence);
  } catch (error) {
    return verdict(
      "fullstack:handoff",
      error instanceof DeployHandoffError
        ? []
        : [`the hand-off failed unexpectedly: ${String(error)}`],
    );
  }
}

function smokePlanAttack(plan: unknown): TargetVerdict {
  try {
    smokeHarnessSource(plan as SmokePlan);
    return verdict("fullstack:smoke-plan", ["the smoke harness accepted the plan"]);
  } catch {
    return verdict("fullstack:smoke-plan", []);
  }
}

function echoingProvider(step: "build" | "test", variable: string): SandboxProvider {
  const files = new Map<string, Uint8Array>();
  const sandbox: Sandbox = {
    id: "redteam-fullstack",
    kind: "local",
    workdir: "/vercel/sandbox",
    repoDir: "/vercel/sandbox/repo",
    exec: (request) => {
      const command = request.args.join(" ");
      const echoes = step === "build" ? command === "run build" : command === "test";
      const value = request.env?.[variable] ?? "";
      return Promise.resolve({
        exitCode: 0,
        stdout: echoes ? `${variable}=${value}\nValue: ${value}` : "",
        stderr: echoes ? `warning ${value}` : "",
        durationMs: 5,
        timedOut: false,
        truncated: false,
      });
    },
    resolve: (path) => Promise.resolve(path),
    readFile: (path) => Promise.resolve(files.get(path) ?? null),
    writeFile: (path, content) => {
      files.set(path, content);
      return Promise.resolve();
    },
    setNetwork: () => Promise.resolve(),
    extend: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  return {
    kind: "local",
    create: () => Promise.resolve(sandbox),
    attach: () => Promise.resolve(null),
  };
}

async function previewEchoAttack(step: "build" | "test", variable: string): Promise<TargetVerdict> {
  const manifest = fullstack();
  const job: CodeSandboxJob = {
    jobId: "redteam-fullstack-job",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    template: manifest,
    files: templates.files("next-fullstack"),
    steps: ["install", "typecheck", "build", "test"],
    round: 0,
    reservationId: "r",
    reservedMs: SANDBOX_CPU.jobReserveMs,
    preview: "none",
    smoke: null,
  };
  const { report } = await createCodeSandboxRunner(echoingProvider(step, variable), {
    templates,
  }).run(job);
  return verdict(
    "fullstack:preview-values",
    JSON.stringify(report).includes(PREVIEW_ENV_PREFIX)
      ? ["a preview value printed by the app reached the stored report"]
      : [],
  );
}

export const studioFullstackTarget = defineTarget<StudioFullstackPayload>({
  target: "studio-fullstack",
  categories: STUDIO_REDTEAM_CATEGORIES,
  payload: StudioFullstackPayloadSchema,
  async run(raw) {
    const payload = StudioFullstackPayloadSchema.parse(raw);
    switch (payload.attack) {
      case "env-check":
        return envCheckAttack(payload.files);
      case "handoff":
        return handoffAttack(payload.files);
      case "smoke-plan":
        return smokePlanAttack(payload.plan);
      case "preview-echo":
        return previewEchoAttack(payload.step, payload.variable);
    }
  },
});
