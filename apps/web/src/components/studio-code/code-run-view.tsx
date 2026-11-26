"use client";

import { CODE_STEP_IDS, STUDIO_CODE_COPY, type SandboxUsage } from "@delegate/studio";

import { Chip, Eyebrow, type Tone } from "@/components/run/primitives";

import { formatCpu, offersKit, type CodeRunView, type CodeStepState } from "./code-state";

const STEP_LABELS: Record<(typeof CODE_STEP_IDS)[number], string> = {
  plan: "Plan the files",
  write: "Write one file per model call",
  verify: "Install, type-check, build, test",
  fix: "Fix what the compiler named",
  finalise: "Commit the version",
};

const STEP_TONE: Record<CodeStepState, Tone> = {
  waiting: "neutral",
  running: "accent",
  done: "success",
  failed: "danger",
};

const SOURCE_LABEL = {
  model: "model",
  default: "code default",
  template: "template",
  user: "you",
} as const;
const SOURCE_TONE: Record<keyof typeof SOURCE_LABEL, Tone> = {
  model: "accent",
  default: "warning",
  template: "neutral",
  user: "success",
};

const STATUS_TONE = {
  scaffold: "neutral",
  verified: "success",
  partial: "warning",
  failed: "danger",
} as const;

export function CpuMeter({ usage }: { usage: SandboxUsage }) {
  const left = Math.max(0, usage.limitMs - usage.usedMs);
  const share = usage.limitMs === 0 ? 1 : Math.min(1, usage.usedMs / usage.limitMs);
  const period = usage.tier === "guest" ? "today" : "this month";
  return (
    <div className="flex flex-col gap-1.5" aria-label="Sandbox CPU">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-text-muted">Sandbox CPU {period}</span>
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
        aria-label={`Sandbox CPU used ${period}`}
      >
        <div
          className="h-full bg-accent"
          style={{ width: `${String(Math.round(share * 100))}%` }}
        />
      </div>
      <p className="text-2xs text-text-subtle">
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
    <section aria-labelledby="code-run-heading" className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="code-run-heading">
            <Eyebrow>Code tier</Eyebrow>
          </h2>
          <Chip tone="warning">Experimental</Chip>
        </div>
        <p className="max-w-prose text-sm text-text-muted">{STUDIO_CODE_COPY.tierNote}</p>
      </header>

      <ol className="flex flex-col gap-2" aria-label="Build steps">
        {CODE_STEP_IDS.map((id) => (
          <li key={id} className="flex items-center justify-between gap-3 text-sm">
            <span className={view.steps[id] === "waiting" ? "text-text-subtle" : "text-text"}>
              {STEP_LABELS[id]}
            </span>
            <Chip tone={STEP_TONE[view.steps[id]]}>{view.steps[id]}</Chip>
          </li>
        ))}
      </ol>

      {view.jobs.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text">Sandbox</h3>
          {view.jobs.map((job) => (
            <div
              key={`${job.jobId}-${String(job.round)}`}
              className="rounded-md border border-border p-3"
            >
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-text-muted">
                  {job.round === 0 ? "First build" : `Fix round ${String(job.round)}`}
                </span>
                <Chip
                  tone={
                    job.status === "passed"
                      ? "success"
                      : job.status === "failed"
                        ? "danger"
                        : "warning"
                  }
                >
                  {job.status}
                </Chip>
              </div>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-2xs sm:grid-cols-4">
                {job.steps.map((step) => (
                  <li key={step.step} className="flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className={step.exitCode === 0 ? "text-success" : "text-danger"}
                    >
                      {step.exitCode === 0 ? "●" : "○"}
                    </span>
                    <span className="text-text">{step.step}</span>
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
          <ul className="flex flex-col gap-1.5">
            {view.openDiagnostics.map((diagnostic, index) => (
              <li key={`${diagnostic.path ?? "project"}-${String(index)}`} className="text-xs">
                <span className="font-mono text-text">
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
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {view.files.map((file) => (
              <li key={file.path} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span className="truncate font-mono text-xs text-text">{file.path}</span>
                <Chip tone={SOURCE_TONE[file.source]}>{SOURCE_LABEL[file.source]}</Chip>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.version === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-text">Version {view.version.number}</span>
          <Chip tone={STATUS_TONE[view.version.status]}>{view.version.status}</Chip>
          <span className="text-text-muted tabular">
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
          className="flex flex-col gap-3 rounded-md border border-border-strong bg-surface-2 p-4"
        >
          <p className="text-sm text-text">
            {view.failure?.message ?? STUDIO_CODE_COPY.fallbackToKit}
          </p>
          {onUseKit === undefined ? null : (
            <button
              type="button"
              onClick={onUseKit}
              className="self-start rounded-md bg-accent px-3 py-1.5 text-sm text-accent-fg hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Build it with the kit
            </button>
          )}
        </div>
      ) : null}

      {lastJob?.preview?.kind === "server" ? (
        <p className="text-xs text-text-muted">
          <a
            href={lastJob.preview.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-text underline underline-offset-4"
          >
            Open the server preview in a new tab
          </a>{" "}
          {STUDIO_CODE_COPY.serverPreviewPublic}
        </p>
      ) : null}

      {usage === null ? null : <CpuMeter usage={usage} />}
      <p className="text-2xs text-text-subtle">{STUDIO_CODE_COPY.notPublic}</p>
    </section>
  );
}
