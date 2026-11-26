import {
  CODE_STEP_IDS,
  CodeUnitResultSchema,
  SandboxJobReportSchema,
  StudioCodeVersionCommittedPayloadSchema,
  type CodeFileSource,
  type CodeStepId,
  type Diagnostic,
  type SandboxJobReport,
  type StudioCodeVersionCommittedPayload,
} from "@delegate/studio";
import { z } from "zod";

export interface CodeRunEventLike {
  type: string;
  stepId?: string | null | undefined;
  payload: unknown;
}

export type CodeStepState = "waiting" | "running" | "done" | "failed";

export interface CodeFileView {
  path: string;
  source: CodeFileSource;
  step: CodeStepId;
  failures: number;
}

export interface CodeRunView {
  steps: Record<CodeStepId, CodeStepState>;
  files: CodeFileView[];
  jobs: SandboxJobReport[];
  openDiagnostics: Diagnostic[];
  cpuMsCharged: number;
  version: StudioCodeVersionCommittedPayload | null;
  notes: string[];
  failure: { code: string; message: string } | null;
  finished: boolean;
  summary: string | null;
}

const MessageSchema = z.object({ text: z.string() });
const FailureSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const CompletedSchema = z.object({ summary: z.string() });

function isStep(id: string | null | undefined): id is CodeStepId {
  return id !== null && id !== undefined && (CODE_STEP_IDS as readonly string[]).includes(id);
}

export function emptyCodeRun(): CodeRunView {
  return {
    steps: {
      plan: "waiting",
      write: "waiting",
      verify: "waiting",
      fix: "waiting",
      finalise: "waiting",
    },
    files: [],
    jobs: [],
    openDiagnostics: [],
    cpuMsCharged: 0,
    version: null,
    notes: [],
    failure: null,
    finished: false,
    summary: null,
  };
}

export function foldCodeRun(events: readonly CodeRunEventLike[]): CodeRunView {
  const view = emptyCodeRun();
  const files = new Map<string, CodeFileView>();
  for (const event of events) {
    switch (event.type) {
      case "step.started":
        if (isStep(event.stepId)) view.steps[event.stepId] = "running";
        break;
      case "step.completed":
        if (isStep(event.stepId)) view.steps[event.stepId] = "done";
        break;
      case "step.failed":
        if (isStep(event.stepId)) view.steps[event.stepId] = "failed";
        break;
      case "studio.code.unit.settled": {
        const unit = CodeUnitResultSchema.safeParse(event.payload);
        if (unit.success)
          files.set(unit.data.path, {
            path: unit.data.path,
            source: unit.data.source,
            step: unit.data.step,
            failures: unit.data.failures.length,
          });
        break;
      }
      case "studio.sandbox.reported": {
        const report = SandboxJobReportSchema.safeParse(event.payload);
        if (report.success) {
          view.jobs.push(report.data);
          view.cpuMsCharged += report.data.cpuMsCharged;
          view.openDiagnostics = report.data.steps.flatMap((step) => step.diagnostics);
        }
        break;
      }
      case "studio.code.version.committed": {
        const committed = StudioCodeVersionCommittedPayloadSchema.safeParse(event.payload);
        if (committed.success) view.version = committed.data;
        break;
      }
      case "agent.message": {
        const message = MessageSchema.safeParse(event.payload);
        if (message.success && !view.notes.includes(message.data.text))
          view.notes.push(message.data.text);
        break;
      }
      case "run.failed": {
        const failed = FailureSchema.safeParse(event.payload);
        view.failure = failed.success
          ? failed.data.error
          : { code: "failed", message: "The build failed." };
        view.finished = true;
        break;
      }
      case "run.completed": {
        const completed = CompletedSchema.safeParse(event.payload);
        view.summary = completed.success ? completed.data.summary : null;
        view.finished = true;
        break;
      }
      default:
        break;
    }
  }
  view.files = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (view.jobs.at(-1)?.status === "passed") view.openDiagnostics = [];
  return view;
}

export function offersKit(view: CodeRunView): boolean {
  return view.failure !== null || view.version?.status === "failed";
}

export function formatCpu(ms: number): string {
  if (ms < 60_000) return `${String(Math.round(ms / 1000))} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return seconds === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(seconds)} s`;
}
