import type { RunStatus } from "@delegate/runtime";
import Link from "next/link";

import type { Tone } from "@/components/run/primitives";
import { missionLabel } from "@/lib/m2-contract";
import { cn } from "@/lib/utils";
import type { ActiveRun, ActiveRuns, RunSnapshot } from "@/server/control/active-runs";

import { Ago, Elapsed } from "./clock";
import { formatCount, formatSpan, shortId } from "./format";
import { EmptyState, Fact, textLink, toneBadge } from "./section";
import { StopRunButton } from "./stop-run-button";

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
    <div
      data-run={run.id}
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6",
        nested ? "py-3" : "p-4",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <Link
            href={`/runs/${run.id}`}
            className="min-w-0 text-sm font-medium break-all text-text transition-colors hover:text-accent"
          >
            {name}
          </Link>
          <span className="badge">{missionLabel(run.mission)}</span>
          <span className={toneBadge(status.tone)}>{status.label}</span>
          {run.execution === "simulated" ? (
            <span className="badge badge-warning">Simulated</span>
          ) : null}
          {run.stalled ? <span className="badge badge-danger">Stalled</span> : null}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-8">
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
    <li className="border-b border-border last:border-b-0">
      <RunRow run={run} renderedAt={renderedAt} staleAfterMs={staleAfterMs} />
      {run.children.length === 0 ? null : (
        <div className="px-4 pb-4">
          <p className="eyebrow">Steps this Autopilot run started ({run.children.length})</p>
          <ol className="mt-1 flex flex-col border-l border-border-strong pl-4">
            {run.children.map((child) => (
              <li key={child.id} className="border-b border-border last:border-b-0">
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
          <Link href="/?focus=mission" className="btn btn-secondary btn-sm">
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
      <ol className="card flex flex-col">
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
