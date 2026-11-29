"use client";

import { CODE_STEP_IDS, STUDIO_CODE_COPY, type SandboxUsage } from "@delegate/studio";

import { cn } from "@/lib/utils";

import { formatCpu, offersKit, type CodeRunView, type CodeStepState } from "./code-state";

const STEP_LABELS: Record<(typeof CODE_STEP_IDS)[number], string> = {
  plan: "Plan the files",
  write: "Write one file per model call",
  verify: "Install, type-check, build, test",
  fix: "Fix what the compiler named",
  finalise: "Commit the version",
};

const STEP_BADGE: Record<CodeStepState, string> = {
  waiting: "",
  running: "badge-accent",
  done: "badge-success",
  failed: "badge-danger",
};

const SOURCE_LABEL = {
  model: "model",
  default: "code default",
  template: "template",
  user: "you",
} as const;
const SOURCE_BADGE: Record<keyof typeof SOURCE_LABEL, string> = {
  model: "badge-accent",
  default: "badge-warning",
  template: "",
  user: "badge-success",
};

const STATUS_BADGE = {
  scaffold: "",
  verified: "badge-success",
  partial: "badge-warning",
  failed: "badge-danger",
} as const;

export function CpuMeter({ usage }: { usage: SandboxUsage }) {
  const left = Math.max(0, usage.limitMs - usage.usedMs);
  const share = usage.limitMs === 0 ? 1 : Math.min(1, usage.usedMs / usage.limitMs);
  return (
    <div className="flex flex-col gap-1.5" aria-label="Sandbox CPU">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-text-muted">Sandbox CPU</span>
        <span className="tabular text-text">
          {formatCpu(usage.usedMs)} used · {formatCpu(left)} left
        </span>
      </div>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={usage.limitMs}
        aria-valuenow={usage.usedMs}
        aria-label="Sandbox CPU used"
      >
        <div
          className="h-full bg-accent"
          style={{ width: `${String(Math.round(share * 100))}%` }}
        />
      </div>
      <p className="field-hint">
        Charged as wall clock times 2 vCPUs, an upper bound of Vercel&rsquo;s active CPU. Resets{" "}
        {new Date(usage.resetsAt).toUTCString().slice(0, 16)}.
      </p>
    </div>
  );
}

export function CodeRunPanel({
  view,
  usage,
  onUseKit,
}: {
  view: CodeRunView;
  usage: SandboxUsage | null;
  onUseKit?: () => void;
}) {
  const lastJob = view.jobs.at(-1);
  return (
    <section aria-labelledby="code-run-heading" className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="code-run-heading" className="text-sm font-medium text-text">
            Code tier
          </h2>
          <span className="badge badge-warning">Experimental</span>
        </div>
        <p className="field-hint max-w-prose text-pretty">{STUDIO_CODE_COPY.tierNote}</p>
      </header>

      <ol
        className="flex flex-col divide-y divide-border rounded-lg border border-border"
        aria-label="Build steps"
      >
        {CODE_STEP_IDS.map((id) => (
          <li key={id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className={view.steps[id] === "waiting" ? "text-text-subtle" : "text-text"}>
              {STEP_LABELS[id]}
            </span>
            <span className={cn("badge", STEP_BADGE[view.steps[id]])}>{view.steps[id]}</span>
          </li>
        ))}
      </ol>

      {view.jobs.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text">Sandbox</h3>
          {view.jobs.map((job) => (
            <div key={`${job.jobId}-${String(job.round)}`} className="card flex flex-col gap-2 p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-text-muted">
                  {job.round === 0 ? "First build" : `Fix round ${String(job.round)}`}
                </span>
                <span
                  className={cn(
                    "badge",
                    job.status === "passed"
                      ? "badge-success"
                      : job.status === "failed"
                        ? "badge-danger"
                        : "badge-warning",
                  )}
                >
                  {job.status}
                </span>
              </div>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-2xs sm:grid-cols-4">
                {job.steps.map((step) => (
                  <li key={step.step} className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        step.exitCode === 0 ? "bg-success" : "border border-danger",
                      )}
                    />
                    <span className="truncate font-mono text-text">{step.step}</span>
                    <span className="tabular text-text-subtle">
                      {step.timedOut ? "timed out" : `${(step.durationMs / 1000).toFixed(1)} s`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="text-xs text-text-muted tabular">
            CPU charged for this build: {formatCpu(view.cpuMsCharged)}
          </p>
        </div>
      )}

      {view.openDiagnostics.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text">
            {view.finished ? "Errors still open" : "What the compiler reported"}
          </h3>
          <ul className="flex max-h-64 flex-col gap-1.5 overflow-auto rounded-md border border-border bg-surface-2 p-3">
            {view.openDiagnostics.map((diagnostic, index) => (
              <li
                key={`${diagnostic.path ?? "project"}-${String(index)}`}
                className="text-xs break-words"
              >
                <span className="font-mono break-all text-text">
                  {diagnostic.path ?? "project"}
                  {diagnostic.line === null ? "" : `:${String(diagnostic.line)}`}
                </span>{" "}
                <span className="text-text-muted">{diagnostic.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.files.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text">Files</h3>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {view.files.map((file) => (
              <li key={file.path} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span className="min-w-0 truncate font-mono text-xs text-text">{file.path}</span>
                <span className={cn("badge", SOURCE_BADGE[file.source])}>
                  {SOURCE_LABEL[file.source]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.version === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium text-text tabular">Version {view.version.number}</span>
          <span className={cn("badge", STATUS_BADGE[view.version.status])}>
            {view.version.status}
          </span>
          <span className="text-xs text-text-muted tabular">
            {view.version.files.model} by a model · {view.version.files.default} code defaults ·{" "}
            {view.version.files.template} from the template
          </span>
        </p>
      )}

      {view.notes.map((note) => (
        <p key={note} className="max-w-prose text-sm text-text-muted">
          {note}
        </p>
      ))}

      {offersKit(view) ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-4"
        >
          <p className="text-sm text-text">
            {view.failure?.message ?? STUDIO_CODE_COPY.fallbackToKit}
          </p>
          {onUseKit === undefined ? null : (
            <button type="button" onClick={onUseKit} className="btn btn-primary btn-sm self-start">
              Build it with the kit
            </button>
          )}
        </div>
      ) : null}

      {lastJob?.preview?.kind === "server" ? (
        <p className="text-xs text-text-muted">
          <a href={lastJob.preview.url} target="_blank" rel="noopener noreferrer" className="link">
            Open the server preview in a new tab
          </a>{" "}
          {STUDIO_CODE_COPY.serverPreviewPublic}
        </p>
      ) : null}

      {usage === null ? null : <CpuMeter usage={usage} />}
      <p className="field-hint">{STUDIO_CODE_COPY.notPublic}</p>
    </section>
  );
}
