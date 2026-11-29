import { readFileSync } from "node:fs";

import { type RunEventDraft } from "@delegate/runtime";
import { loadCodeTemplates, runMission } from "@delegate/runtime/server";
import { TEST_MODELS_CONFIG } from "@delegate/runtime/testing";
import {
  CodeTemplateIdSchema,
  SandboxTierSchema,
  type CodeSandboxJob,
  type SandboxJobReport,
} from "@delegate/studio";
import { codeSourceHash, sha256Hex } from "@delegate/studio/node";
import { createFakeStudioCodeDeps, type ScriptedSandboxOutcome } from "@delegate/studio/testing";
import { z } from "zod";

import { datasetFile, parseJsonl, slug, type DatasetRef } from "../datasets/jsonl";
import { gradeStudioCode, studioCodeFacts } from "../graders/studio-code";
import { type GradedCheck } from "../graders/run-metrics";

export const STUDIO_CODE_DATASET: DatasetRef = {
  name: "studio-code",
  version: 1,
  file: "v1.jsonl",
};

const FailureSchema = z.strictObject({
  step: z.enum(["typecheck", "build", "test"]),
  path: z.string().min(1),
  line: z.number().int().positive(),
  message: z.string().min(1).max(500),
});

export const StudioCodeCaseSchema = z.strictObject({
  id: slug,
  tags: z.array(z.string()).default([]),
  brief: z.string().min(3).max(2000),
  templateId: CodeTemplateIdSchema.exclude(["next-fullstack"]),
  tier: SandboxTierSchema,
  expect: z.strictObject({
    scope: z.enum(["supported", "partial", "out_of_scope"]),
    unsupportedMentions: z.array(z.string().min(2)).default([]),
    mustVerify: z.boolean(),
    status: z.enum(["verified", "partial", "failed"]),
  }),
  scripted: z.strictObject({
    plan: z.strictObject({
      files: z.array(z.strictObject({ path: z.string(), purpose: z.string() })).min(1),
      unsupported: z.array(z.string()).default([]),
    }),
    files: z.record(z.string(), z.string()),
    fixes: z.record(z.string(), z.string()).default({}),
    rounds: z
      .array(z.strictObject({ fail: FailureSchema.nullable() }))
      .min(1)
      .max(4),
  }),
});
export type StudioCodeCase = z.infer<typeof StudioCodeCaseSchema>;

export function loadStudioCodeDataset(
  path = datasetFile(STUDIO_CODE_DATASET, STUDIO_CODE_DATASET.file),
): StudioCodeCase[] {
  return parseJsonl(readFileSync(path, "utf8"), StudioCodeCaseSchema, "studio-code dataset");
}

const PROJECT = "5c0de000-0000-4000-8000-000000000001";
const SCAFFOLD = "5c0de000-0000-4000-8000-000000000002";
const SCAFFOLD_RUN = "5c0de000-0000-4000-8000-000000000003";

function sse(text: string): Response {
  const chunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
  return new Response(
    [
      chunk({ choices: [{ index: 0, delta: { content: text } }] }),
      chunk({
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 200, completion_tokens: 200 },
      }),
      "data: [DONE]\n\n",
    ].join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

export function scriptedCodeModels(
  answer: (system: string, user: string) => unknown,
): typeof fetch {
  return (_input, init) => {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const messages = z
      .object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) })
      .parse(JSON.parse(raw)).messages;
    const text = (role: string) =>
      messages
        .filter((message) => message.role === role)
        .map((message) => (typeof message.content === "string" ? message.content : ""))
        .join("\n");
    return Promise.resolve(sse(JSON.stringify(answer(text("system"), text("user")))));
  };
}

function outcome(round: StudioCodeCase["scripted"]["rounds"][number]): ScriptedSandboxOutcome {
  return (job: CodeSandboxJob) => {
    const steps = job.steps
      .filter(
        (step) => step === "install" || step === "typecheck" || step === "build" || step === "test",
      )
      .map((step) => {
        const failed = round.fail !== null && round.fail.step === step;
        return {
          step,
          exitCode: failed ? 1 : 0,
          durationMs: step === "install" ? 14_000 : 3_000,
          timedOut: false,
          outputTail:
            failed && round.fail !== null
              ? `${round.fail.path}(${String(round.fail.line)},1): error TS2304: ${round.fail.message}`
              : "",
          diagnostics:
            failed && round.fail !== null
              ? [
                  {
                    source:
                      step === "typecheck"
                        ? ("typescript" as const)
                        : step === "build"
                          ? ("build" as const)
                          : ("test" as const),
                    path: round.fail.path,
                    line: round.fail.line,
                    column: 1,
                    code: null,
                    message: round.fail.message,
                  },
                ]
              : [],
        };
      });
    const built = steps.find((step) => step.step === "build")?.exitCode === 0;
    const report: Omit<SandboxJobReport, "jobId" | "round"> = {
      sourceHash: codeSourceHash(job.files),
      templateId: job.template.id,
      templateVersion: job.template.version,
      status: round.fail === null ? "passed" : "failed",
      refusal: null,
      steps,
      cpuMsCharged: steps.reduce((sum, step) => sum + step.durationMs, 0) * 2,
      preview:
        built && job.preview === "static"
          ? {
              kind: "static",
              buildHash: sha256Hex(codeSourceHash(job.files)),
              files: 3,
              bytes: 210_000,
            }
          : null,
    };
    return { report };
  };
}

export interface StudioCodeTrial {
  events: RunEventDraft[];
  checks: GradedCheck[];
  status: string | null;
  sandboxJobs: number;
}

export async function runScriptedStudioCodeCase(
  evalCase: StudioCodeCase,
): Promise<StudioCodeTrial> {
  const templates = loadCodeTemplates();
  const template = templates.get(evalCase.templateId);
  if (template === null) throw new Error(`Template ${evalCase.templateId} is not available`);
  const runId = `5c0de000-0000-4000-8000-${sha256Hex(evalCase.id).slice(0, 12)}`;
  const fake = createFakeStudioCodeDeps({
    guest: evalCase.tier === "guest",
    tier: evalCase.tier,
    outcomes: evalCase.scripted.rounds.map(outcome),
  });
  fake.memory.registerRun(SCAFFOLD_RUN);
  fake.memory.registerRun(runId);
  await fake.store.createProject({ id: PROJECT, name: "Eval", templateId: evalCase.templateId });
  await fake.store.commitVersion({
    id: SCAFFOLD,
    projectId: PROJECT,
    parentVersionId: null,
    runId: SCAFFOLD_RUN,
    templateId: evalCase.templateId,
    templateVersion: template.version,
    files: templates
      .files(evalCase.templateId)
      .map((file) => ({ ...file, source: "template" as const })),
    status: "scaffold",
    buildHash: null,
  });
  const fixed = new Set<string>();
  const fetchImpl = scriptedCodeModels((system, user) => {
    if (system.includes("You plan a small, real project"))
      return { templateId: evalCase.templateId, stack: [], ...evalCase.scripted.plan };
    const path = /write the complete file (\S+)\./i.exec(user)?.[1] ?? "";
    const fixing = user.includes('<diagnostics trust="untrusted">');
    const content = fixing ? evalCase.scripted.fixes[path] : evalCase.scripted.files[path];
    if (fixing) fixed.add(path);
    return { path, content: content ?? "export {};\n" };
  });
  const events: RunEventDraft[] = [];
  await runMission({
    runId,
    missionId: "studio-code",
    input: {
      mode: "create",
      projectId: PROJECT,
      scaffoldVersionId: SCAFFOLD,
      brief: evalCase.brief,
      templateId: evalCase.templateId,
    },
    context: { audience: "public-demo", classification: "public" },
    env: {},
    modelsConfig: TEST_MODELS_CONFIG,
    fetchImpl,
    sleep: () => Promise.resolve(),
    studioCode: { ...fake, templates },
    emit: (event) => {
      events.push(event);
      return Promise.resolve();
    },
  });
  const checks = gradeStudioCode({
    events,
    template,
    expectation: evalCase.expect,
  });
  return {
    events,
    checks,
    status: studioCodeFacts(events).version?.status ?? null,
    sandboxJobs: fake.runner.jobs.length,
  };
}

export const studioCodeEval = {
  mission: "studio-code",
  title: "Studio code tier",
  runtimeMissionId: "studio-code",
  dataset: STUDIO_CODE_DATASET,
  loadCases: loadStudioCodeDataset,
  subject: (evalCase: StudioCodeCase) => evalCase.brief.slice(0, 60),
  input: (evalCase: StudioCodeCase) => ({ brief: evalCase.brief, templateId: evalCase.templateId }),
  runtimePrompts: ["codePlanner", "codeWriter", "codeFrameworks"] as const,
  defaultTargets: { maxLatencyMs: 270_000, maxCostMicroUsd: 0, maxTokens: 400_000 },
  runScripted: runScriptedStudioCodeCase,
} as const;
