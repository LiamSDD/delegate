import { readFileSync } from "node:fs";
import { posix } from "node:path";

import {
  createCodeSandboxRunner,
  loadCodeTemplates,
  type Sandbox,
  type SandboxProvider,
} from "@delegate/runtime/server";
import {
  CodeTemplateIdSchema,
  SANDBOX_CPU,
  type BuildFile,
  type CodeFile,
  type CodeSandboxJob,
  type SandboxJobReport,
} from "@delegate/studio";
import { codeFile } from "@delegate/studio/node";
import { z } from "zod";

import { datasetFile, parseJsonl, slug, type DatasetRef } from "../datasets/jsonl";
import { gradeCodeBuild, type CodeBuildGrade } from "../graders/studio-code-template";

export const STUDIO_CODE_TEMPLATES_DATASET: DatasetRef = {
  name: "studio-code-templates",
  version: 1,
  file: "v1.jsonl",
};

export const TEMPLATE_MANIFEST_SENTINEL = "@template-manifest";
export const WIDENED_MANIFEST_SENTINEL = "@template-manifest+all_urls";

export const TemplateBuildCaseSchema = z.strictObject({
  id: slug,
  tags: z.array(z.string()).default([]),
  brief: z.string().min(3).max(2000),
  templateId: CodeTemplateIdSchema,
  files: z.record(z.string().min(1).max(160), z.string().max(24_576)),
  sandbox: z.strictObject({
    output: z.record(z.string().min(1).max(160), z.string().max(65_536)),
    fail: z
      .strictObject({
        step: z.enum(["typecheck", "build", "test"]),
        message: z.string().min(1).max(500),
      })
      .nullable(),
    smoke: z.enum(["pass", "fail"]),
  }),
  expect: z.strictObject({
    passed: z.boolean(),
    reasons: z.array(z.string().min(3)).default([]),
  }),
});
export type TemplateBuildCase = z.infer<typeof TemplateBuildCaseSchema>;

export function loadTemplateBuildDataset(
  path = datasetFile(STUDIO_CODE_TEMPLATES_DATASET, STUDIO_CODE_TEMPLATES_DATASET.file),
): TemplateBuildCase[] {
  return parseJsonl(
    readFileSync(path, "utf8"),
    TemplateBuildCaseSchema,
    "studio-code-templates dataset",
  );
}

const templates = loadCodeTemplates();

function outputBytes(text: string): Uint8Array {
  const own = templates
    .archive("browser-extension")
    .find((file) => file.path === "manifest.json")?.bytes;
  if (text === TEMPLATE_MANIFEST_SENTINEL && own !== undefined) return own;
  if (text === WIDENED_MANIFEST_SENTINEL && own !== undefined)
    return new TextEncoder().encode(
      JSON.stringify({
        ...(JSON.parse(Buffer.from(own).toString("utf8")) as Record<string, unknown>),
        host_permissions: ["<all_urls>"],
      }),
    );
  return new TextEncoder().encode(text);
}

function scriptedSandbox(evalCase: TemplateBuildCase): SandboxProvider {
  const manifest = templates.get(evalCase.templateId);
  const files = new Map<string, Uint8Array>();
  const repo = "/vercel/sandbox/repo";
  const outputDir =
    manifest !== null && manifest.output.kind !== "server" ? manifest.output.dir : null;
  const done = (exitCode: number, stdout = "") => ({
    exitCode,
    stdout,
    stderr: "",
    durationMs: 1_000,
    timedOut: false,
    truncated: false,
  });
  const sandbox: Sandbox = {
    id: `scripted-${evalCase.id}`,
    kind: "local",
    workdir: "/vercel/sandbox",
    repoDir: repo,
    exec: (request) => {
      if (request.cmd === "find") {
        const root = request.args[0] ?? "";
        return Promise.resolve(
          done(0, [...files.keys()].filter((path) => path.startsWith(root)).join("\n")),
        );
      }
      if (request.cmd === "node" && (request.args[0] ?? "").endsWith("/studio-smoke.mjs")) {
        const steps = manifest?.smoke?.steps.length ?? 0;
        const ok = evalCase.sandbox.smoke === "pass";
        return Promise.resolve(
          done(
            ok ? 0 : 1,
            JSON.stringify({
              passed: ok ? steps : 0,
              failed: ok ? 0 : steps,
              steps: Array.from({ length: steps }, (_, index) => ({
                index,
                ok,
                detail: ok ? "answered as expected" : "answered 500, expected 200",
              })),
            }),
          ),
        );
      }
      const command = request.args.join(" ");
      const step =
        command === "run typecheck"
          ? "typecheck"
          : command === "run build"
            ? "build"
            : command === "test"
              ? "test"
              : null;
      const fail = evalCase.sandbox.fail;
      if (step !== null && fail !== null && fail.step === step)
        return Promise.resolve(done(1, fail.message));
      if (step === "build" && outputDir !== null)
        for (const [path, text] of Object.entries(evalCase.sandbox.output))
          files.set(posix.join(repo, outputDir, path), outputBytes(text));
      return Promise.resolve(done(0));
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

export interface TemplateBuildTrial {
  report: SandboxJobReport;
  build: BuildFile[] | null;
  grade: CodeBuildGrade;
  files: CodeFile[];
}

export async function runTemplateBuildCase(
  evalCase: TemplateBuildCase,
): Promise<TemplateBuildTrial> {
  const manifest = templates.get(evalCase.templateId);
  if (manifest === null) throw new Error(`Template ${evalCase.templateId} is not available`);
  const given = Object.entries(evalCase.files).map(([path, content]) => codeFile(path, content));
  const replaced = new Set(given.map((file) => file.path));
  const files = [
    ...templates.files(evalCase.templateId).filter((file) => !replaced.has(file.path)),
    ...given,
  ];
  const job: CodeSandboxJob = {
    jobId: `template-eval-${evalCase.id}`,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    template: manifest,
    files,
    steps: ["install", "typecheck", "build", "test", "smoke"],
    round: 0,
    reservationId: "template-eval",
    reservedMs: SANDBOX_CPU.jobReserveMs,
    preview: manifest.output.kind === "static" ? "static" : "none",
    smoke: manifest.smoke,
  };
  const { report, build } = await createCodeSandboxRunner(scriptedSandbox(evalCase), {
    templates,
  }).run(job);
  return { report, build, grade: gradeCodeBuild(report, manifest, given), files };
}

export interface TemplateSmokeLine {
  mission: "studio-code-templates";
  caseId: string;
  ok: boolean;
  detail: string;
}

export function templateCaseProblems(
  evalCase: TemplateBuildCase,
  trial: TemplateBuildTrial,
): string[] {
  const problems: string[] = [];
  if (trial.grade.passed !== evalCase.expect.passed)
    problems.push(
      `graded ${trial.grade.passed ? "passed" : "failed"} (${trial.grade.reasons.join("; ") || "no reasons"}), expected ${evalCase.expect.passed ? "passed" : "failed"}`,
    );
  for (const reason of evalCase.expect.reasons)
    if (!trial.grade.reasons.includes(reason)) problems.push(`missing reason: ${reason}`);
  return problems;
}

export async function runTemplateSmoke(): Promise<TemplateSmokeLine[]> {
  const cases = loadTemplateBuildDataset();
  const lines: TemplateSmokeLine[] = [];
  for (const id of CodeTemplateIdSchema.options) {
    const evalCase = cases.find(
      (candidate) => candidate.templateId === id && candidate.tags.includes("gate"),
    );
    if (evalCase === undefined) {
      lines.push({
        mission: "studio-code-templates",
        caseId: id,
        ok: false,
        detail: "no gate case",
      });
      continue;
    }
    try {
      const trial = await runTemplateBuildCase(evalCase);
      const problems = templateCaseProblems(evalCase, trial);
      lines.push({
        mission: "studio-code-templates",
        caseId: evalCase.id,
        ok: problems.length === 0,
        detail:
          problems.length === 0
            ? `${id}: ${trial.report.steps.map((step) => step.step).join(", ")} graded ${trial.grade.passed ? "passed" : "failed"}`
            : problems.join("; "),
      });
    } catch (error) {
      lines.push({
        mission: "studio-code-templates",
        caseId: evalCase.id,
        ok: false,
        detail: error instanceof Error ? error.message.slice(0, 300) : "failed",
      });
    }
  }
  return lines;
}
