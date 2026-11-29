import type { RunStatus } from "@delegate/runtime";
import Link from "next/link";

import type { Tone } from "@/components/run/primitives";
import { missionLabel } from "@/lib/m2-contract";
import { cn } from "@/lib/utils";
import type { ActiveRun, ActiveRuns, RunSnapshot } from "@/server/control/active-runs";

import { Ago, Elapsed } from "./clock";
import { formatCount, formatSpan, shortId } from "./format";
import { EmptyState, Fact, textLink, toneBadge, toneText } from "./section";
import { StopRunButton } from "./stop-run-button";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const RUN_STATUS: Record<RunStatus, { label: string; tone: Tone }> = {
  planning: { label: "Planning", tone: "accent" },
  awaiting_plan_approval: { label: "Plan needs approval", tone: "warning" },
  running: { label: "Running", tone: "accent" },
  awaiting_approval: { label: "Needs approval", tone: "warning" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed or stopped", tone: "danger" },
};

function isActive(run: RunSnapshot): boolean {
  return run.status !== "completed" && run.status !== "failed";
}

function StepFact({ run }: { run: RunSnapshot }) {
  if (run.step === null) return <span className="text-text-muted">no step started yet</span>;
  return (
    <>
      <span className="font-mono text-xs">{run.step.id}</span>{" "}
      <span className="text-text-muted">
        {run.step.state === "running" ? "· in progress" : "· finished, next not started"}
      </span>
    </>
  );
}

function StatusDot({ run, nested }: { run: RunSnapshot; nested: boolean }) {
  const live = isActive(run) && !run.stalled;
  const tone = run.stalled ? "danger" : RUN_STATUS[run.status].tone;
  return (
    <span
      aria-hidden="true"
      className={cn("relative flex size-2 shrink-0", nested ? "mt-1.5" : "mt-2", toneText(tone))}
    >
      {live ? (
        <span className="absolute inset-0 rounded-full bg-current opacity-60 motion-safe:animate-ping" />
      ) : null}
      <span className="relative size-2 rounded-full bg-current" />
    </span>
  );
}

function RunRow({
  run,
  renderedAt,
  staleAfterMs,
  nested = false,
}: {
  run: RunSnapshot;
  renderedAt: number;
  staleAfterMs: number;
  nested?: boolean;
}) {
  const status = RUN_STATUS[run.status];
  const name = run.target ?? shortId(run.id);
  const active = isActive(run);
  return (
    <div data-run={run.id} className={cn("@container min-w-0", nested ? "py-3" : "p-4")}>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
            <div className="flex min-w-0 items-start gap-2">
              <StatusDot run={run} nested={nested} />
              <Link
                href={`/runs/${run.id}`}
                className={cn(
                  "min-w-0 font-medium break-all text-text transition-colors hover:text-accent",
                  nested ? "text-sm" : "text-base",
                )}
              >
                {name}
              </Link>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="badge">{missionLabel(run.mission)}</span>
              <span className={toneBadge(status.tone)}>{status.label}</span>
              {run.execution === "simulated" ? (
                <span className="badge badge-warning">Simulated</span>
              ) : null}
              {run.stalled ? <span className="badge badge-danger">Stalled</span> : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-start gap-2">
            {active ? <StopRunButton runId={run.id} name={name} /> : null}
            <Link
              href={`/runs/${run.id}`}
              className="btn btn-secondary btn-sm"
              aria-label={`Open run ${name}`}
            >
              Open run
            </Link>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 @2xl:grid-cols-5">
          <Fact label="Current step" className="col-span-2">
            <StepFact run={run} />
          </Fact>
          <Fact label={active ? "Elapsed" : "Took"}>
            {run.finishedAt === null ? (
              <Elapsed since={run.createdAt.toISOString()} renderedAt={renderedAt} />
            ) : (
              formatSpan(run.finishedAt.getTime() - run.createdAt.getTime())
            )}
          </Fact>
          <Fact label="Tokens, in + out">{formatCount(run.tokens)}</Fact>
          <Fact label="Last event">
            {run.lastEventAt === null ? (
              <span className="text-text-muted">none yet</span>
            ) : (
              <Ago at={run.lastEventAt.toISOString()} renderedAt={renderedAt} />
            )}
          </Fact>
        </dl>
        {run.stalled ? (
          <p className="max-w-2xl text-sm text-text-muted">
            Nothing logged for over {formatSpan(staleAfterMs)}. Open the run: its page revives a run
            that lost its worker, or closes it. This page only reads.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Parent({
  run,
  renderedAt,
  staleAfterMs,
}: {
  run: ActiveRun;
  renderedAt: number;
  staleAfterMs: number;
}) {
  return (
    <li className="card min-w-0">
      <RunRow run={run} renderedAt={renderedAt} staleAfterMs={staleAfterMs} />
      {run.children.length === 0 ? null : (
        <div className="rounded-b-lg border-t border-border bg-surface-2/50 px-4 pt-3 pb-1">
          <p className="eyebrow">Steps this Autopilot run started ({run.children.length})</p>
          <ol className="mt-1 flex flex-col divide-y divide-border border-l border-border-strong pl-4">
            {run.children.map((child) => (
              <li key={child.id} className="min-w-0">
                <RunRow run={child} renderedAt={renderedAt} staleAfterMs={staleAfterMs} nested />
              </li>
            ))}
          </ol>
        </div>
      )}
    </li>
  );
}

export function ActiveRunsList({
  active,
  renderedAt,
  staleAfterMs,
  limit,
}: {
  active: ActiveRuns;
  renderedAt: number;
  staleAfterMs: number;
  limit: number;
}) {
  if (active.runs.length === 0)
    return (
      <EmptyState
        title="No runs are active"
        action={
          <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
            Start a run
          </Link>
        }
      >
        A run appears here the moment it starts, with its mission, target, current step, elapsed
        time and tokens, and a Stop button. Autopilot runs list the steps they started.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <ol className="stagger flex flex-col gap-3">
        {active.runs.map((run) => (
          <Parent key={run.id} run={run} renderedAt={renderedAt} staleAfterMs={staleAfterMs} />
        ))}
      </ol>
      {active.truncated ? (
        <p className="text-xs text-text-subtle">
          Showing the newest {limit} active runs. Older ones are on the{" "}
          <Link href="/runs" className={textLink}>
            runs page
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
