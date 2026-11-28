import {
  CodeUnitResultSchema,
  SandboxJobReportSchema,
  StudioCodeVersionCommittedPayloadSchema,
  studioCodePlaybookKey,
  type CodeTemplateId,
  type CodeUnitResult,
  type SandboxJobReport,
} from "@delegate/studio";

import { LESSON_LIMITS, RunLessonsSchema, type Lesson, type RunLessons } from "./lessons";

export interface CodeLessonEvent {
  type: string;
  payload: unknown;
}

const DIAGNOSTIC_CODE = /^TS\d{1,5}$/;

export function fileKind(path: string): "test" | "style" | "component" | "logic" | "other" {
  if (/\.test\.tsx?$/.test(path)) return "test";
  if (path.endsWith(".css")) return "style";
  if (path.endsWith(".tsx")) return "component";
  if (path.endsWith(".ts")) return "logic";
  return "other";
}

function lesson(
  key: string,
  kind: Lesson["kind"],
  polarity: Lesson["polarity"],
  text: string,
  stepId?: string,
): Lesson {
  return {
    key,
    kind,
    polarity,
    text: text.slice(0, LESSON_LIMITS.textChars),
    ...(stepId === undefined ? {} : { stepId }),
  };
}

export function studioCodeLessons(input: {
  runId: string;
  events: readonly CodeLessonEvent[];
  at: string;
  templateId?: CodeTemplateId;
}): RunLessons | null {
  const units: CodeUnitResult[] = [];
  const reports: SandboxJobReport[] = [];
  let status: string | null = null;
  let templateId = input.templateId;
  let failed = false;
  for (const event of input.events) {
    if (event.type === "studio.code.unit.settled") {
      const parsed = CodeUnitResultSchema.safeParse(event.payload);
      if (parsed.success) units.push(parsed.data);
    } else if (event.type === "studio.sandbox.reported") {
      const parsed = SandboxJobReportSchema.safeParse(event.payload);
      if (parsed.success) {
        reports.push(parsed.data);
        templateId ??= parsed.data.templateId;
      }
    } else if (event.type === "studio.code.version.committed") {
      const parsed = StudioCodeVersionCommittedPayloadSchema.safeParse(event.payload);
      if (parsed.success) {
        status = parsed.data.status;
        templateId = parsed.data.templateId;
      }
    } else if (event.type === "run.failed") failed = true;
  }
  if (templateId === undefined) return null;

  const lessons: Lesson[] = [];
  const last = reports.at(-1);
  const fixedCodes = new Map<string, number>();
  for (const report of reports.slice(0, -1))
    for (const step of report.steps)
      for (const diagnostic of step.diagnostics)
        if (diagnostic.code !== null && DIAGNOSTIC_CODE.test(diagnostic.code))
          fixedCodes.set(
            diagnostic.code.toLowerCase(),
            (fixedCodes.get(diagnostic.code.toLowerCase()) ?? 0) + 1,
          );
  const openCodes = new Set(
    (last?.steps ?? []).flatMap((step) =>
      step.diagnostics
        .map((diagnostic) => diagnostic.code?.toLowerCase())
        .filter((code) => code !== undefined && DIAGNOSTIC_CODE.test(code.toUpperCase())),
    ),
  );
  for (const [code, count] of [...fixedCodes].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    const solved = !openCodes.has(code);
    lessons.push(
      lesson(
        `sandbox:diagnostic:${code}`,
        "sandbox",
        solved ? "keep" : "avoid",
        `${code.toUpperCase()} needed a fix ${String(count)} time(s) and was ${solved ? "fixed" : "still open"} after the fix loop`,
        "fix",
      ),
    );
  }

  const defaulted = new Map<string, number>();
  for (const unit of units)
    if (unit.source === "default")
      defaulted.set(fileKind(unit.path), (defaulted.get(fileKind(unit.path)) ?? 0) + 1);
  for (const [kind, count] of defaulted)
    lessons.push(
      lesson(
        `fallback:default:${kind}`,
        "fallback",
        "avoid",
        `${String(count)} ${kind} file(s) kept the code default because no model wrote them`,
        "write",
      ),
    );

  const rounds = Math.max(0, ...reports.map((report) => report.round));
  if (reports.length > 0)
    lessons.push(
      lesson(
        `sandbox:fix_yield:${String(rounds)}`,
        "sandbox",
        status === "verified" ? "keep" : "avoid",
        `${String(rounds)} fix round(s) ended ${status ?? "without a version"}`,
        "fix",
      ),
    );
  const jobs = new Map<string, number>();
  for (const report of reports)
    jobs.set(report.jobId, (jobs.get(report.jobId) ?? 0) + report.cpuMsCharged);
  for (const [, ms] of [...jobs].slice(0, 1))
    lessons.push(
      lesson(
        `sandbox:cpu_per_job:${templateId}`,
        "sandbox",
        "keep",
        `a ${templateId} job charged ${String(Math.round(ms / 1000))} s of sandbox CPU`,
        "verify",
      ),
    );
  if (failed && reports.length === 0)
    lessons.push(
      lesson(
        "failure:no_sandbox_job",
        "failure",
        "avoid",
        "the run ended before any sandbox job ran",
        "verify",
      ),
    );

  return RunLessonsSchema.parse({
    runId: input.runId,
    key: studioCodePlaybookKey(templateId),
    outcome: failed ? "failed" : "completed",
    success: status === "verified" ? 1 : status === "partial" ? 0.5 : 0,
    at: input.at,
    reflectedBy: "deterministic",
    lessons: lessons.slice(0, LESSON_LIMITS.perRun),
  });
}
