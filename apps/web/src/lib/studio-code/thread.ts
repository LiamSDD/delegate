import {
  CODE_STEP_IDS,
  CodeFileSourceSchema,
  CodeFilePathSchema,
  CodeStepIdSchema,
  DiagnosticSchema,
  SandboxJobStatusSchema,
  SandboxJobStepSchema,
  StudioCodeVersionCommittedPayloadSchema,
  type CodeStepId,
} from "@delegate/studio";
import { z } from "zod";

import { foldCodeRun, type CodeRunEventLike } from "@/components/studio-code/code-state";

const StepStateSchema = z.enum(["waiting", "running", "done", "failed"]);

export const CodeChecksSchema = z.strictObject({
  status: SandboxJobStatusSchema,
  round: z.number().int().nonnegative(),
  steps: z
    .array(
      z.strictObject({
        step: SandboxJobStepSchema,
        exitCode: z.number().int().nullable(),
        durationMs: z.number().int().nonnegative(),
        timedOut: z.boolean(),
        outputTail: z.string().max(2_000),
      }),
    )
    .max(8),
  diagnostics: z.array(DiagnosticSchema).max(40),
});
export type CodeChecks = z.infer<typeof CodeChecksSchema>;

export const CodeThreadEntrySchema = z.strictObject({
  runId: z.uuid(),
  mode: z.enum(["create", "change"]),
  request: z.string().max(2_000),
  createdAt: z.iso.datetime({ offset: true }),
  finished: z.boolean(),
  steps: z.record(CodeStepIdSchema, StepStateSchema),
  files: z
    .array(z.strictObject({ path: CodeFilePathSchema, source: CodeFileSourceSchema }))
    .max(120),
  checks: CodeChecksSchema.nullable(),
  jobs: z.number().int().nonnegative(),
  cpuMsCharged: z.number().int().nonnegative(),
  version: StudioCodeVersionCommittedPayloadSchema.nullable(),
  notes: z.array(z.string().max(1_500)).max(20),
  failure: z.strictObject({ code: z.string().max(80), message: z.string().max(1_000) }).nullable(),
  summary: z.string().max(1_000).nullable(),
  serverPreview: z
    .strictObject({ url: z.url({ protocol: /^https$/ }), expiresAt: z.iso.datetime() })
    .nullable(),
});
export type CodeThreadEntry = z.infer<typeof CodeThreadEntrySchema>;

const RequestInputSchema = z.union([
  z.object({ mode: z.literal("create"), brief: z.string() }),
  z.object({ mode: z.literal("change"), request: z.string() }),
]);

export const RUNNER_PLAN_NOTE = "Using the mission's default plan.";

export interface CodeRunMeta {
  runId: string;
  input: unknown;
  createdAt: string;
}

function tail(text: string, max: number): string {
  return text.length <= max ? text : text.slice(text.length - max);
}

export function codeRunRequest(input: unknown): { mode: "create" | "change"; request: string } {
  const parsed = RequestInputSchema.safeParse(input);
  if (!parsed.success) return { mode: "change", request: "" };
  return parsed.data.mode === "create"
    ? { mode: "create", request: parsed.data.brief.slice(0, 2_000) }
    : { mode: "change", request: parsed.data.request.slice(0, 2_000) };
}

export function codeThreadEntry(
  meta: CodeRunMeta,
  events: readonly CodeRunEventLike[],
  now: Date = new Date(),
): CodeThreadEntry {
  const view = foldCodeRun(events);
  const last = view.jobs.at(-1);
  const preview = [...view.jobs].reverse().find((job) => job.preview?.kind === "server")?.preview;
  const steps = Object.fromEntries(CODE_STEP_IDS.map((id) => [id, view.steps[id]])) as Record<
    CodeStepId,
    (typeof view.steps)[CodeStepId]
  >;
  return {
    runId: meta.runId,
    ...codeRunRequest(meta.input),
    createdAt: meta.createdAt,
    finished: view.finished,
    steps,
    files: view.files.slice(0, 120).map((file) => ({ path: file.path, source: file.source })),
    checks:
      last === undefined
        ? null
        : {
            status: last.status,
            round: last.round,
            steps: last.steps.slice(0, 8).map((step) => ({
              step: step.step,
              exitCode: step.exitCode,
              durationMs: step.durationMs,
              timedOut: step.timedOut,
              outputTail: step.exitCode === 0 ? "" : tail(step.outputTail, 2_000),
            })),
            diagnostics: view.openDiagnostics.slice(0, 40),
          },
    jobs: view.jobs.length,
    cpuMsCharged: view.cpuMsCharged,
    version: view.version,
    notes: view.notes
      .filter((note) => !note.startsWith(RUNNER_PLAN_NOTE))
      .slice(-20)
      .map((note) => note.slice(0, 1_500)),
    failure:
      view.failure === null
        ? null
        : { code: view.failure.code.slice(0, 80), message: view.failure.message.slice(0, 1_000) },
    summary: view.summary?.slice(0, 1_000) ?? null,
    serverPreview:
      preview?.kind === "server" && Date.parse(preview.expiresAt) > now.getTime()
        ? { url: preview.url, expiresAt: new Date(preview.expiresAt).toISOString() }
        : null,
  };
}
