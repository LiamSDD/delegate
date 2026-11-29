"use client";

import { RefreshCw, Square } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import type { GoalCoverage } from "@delegate/runtime";

import { missionLabel } from "@/lib/m2-contract";
import {
  type CitationMetric,
  costLabel,
  elapsedMs,
  formatDuration,
  formatTokens,
  type ModelMixEntry,
  type RunView,
} from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import { actionButton, Chip, LiveDot, type Tone } from "./primitives";

type ReadyView = Extract<RunView, { ok: true }>;

const STATUS: Record<ReadyView["state"]["status"], { label: string; tone: Tone }> = {
  planning: { label: "Planning", tone: "accent" },
  awaiting_plan_approval: { label: "Awaiting plan approval", tone: "warning" },
  running: { label: "Running", tone: "accent" },
  awaiting_approval: { label: "Needs approval", tone: "warning" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

const OUTCOME_LABEL: Partial<Record<string, { label: string; tone: Tone }>> = {
  cancelled: { label: "Stopped", tone: "neutral" },
  budget: { label: "Budget hit", tone: "warning" },
  policy: { label: "Policy denied", tone: "danger" },
  capacity: { label: "No capacity", tone: "warning" },
  site_unreachable: { label: "Site unreachable", tone: "warning" },
  invalid_input: { label: "Input rejected", tone: "neutral" },
  synthesis_invalid: { label: "Deliverable invalid", tone: "danger" },
  plan_rejected: { label: "Plan rejected", tone: "neutral" },
  unsupported: { label: "Unverified", tone: "warning" },
  worker_lost: { label: "Worker lost", tone: "danger" },
  runtime_unavailable: { label: "Not started", tone: "neutral" },
};

function Metric({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-xs text-text-subtle">{label}</dt>
      <dd className="flex min-h-5 min-w-0 flex-wrap items-center gap-1.5 text-sm text-text tabular">
        {children}
      </dd>
    </div>
  );
}

function CitationBadge({ metric }: { metric: CitationMetric | null }) {
  if (metric === null) return <span className="text-text-subtle">n/a</span>;
  if (metric.kind === "reported") {
    const value = Math.round(metric.value * 100);
    return (
      <>
        <Chip tone={value >= 90 ? "success" : value >= 75 ? "neutral" : "warning"}>{value}%</Chip>
        {metric.checked === null ? null : (
          <span className="text-xs text-text-subtle">{metric.checked} checked</span>
        )}
      </>
    );
  }
  const all = metric.resolved === metric.total;
  return (
    <span title="Citations that resolve to a fetched source; the critic's accuracy was not reported">
      <Chip tone={all ? "success" : "warning"}>
        {metric.resolved}/{metric.total} resolved
      </Chip>
    </span>
  );
}

const COVERAGE_BADGE: Record<GoalCoverage["verdict"], { label: string; tone: Tone }> = {
  answered: { label: "answered", tone: "success" },
  partly: { label: "partly", tone: "warning" },
  not_answered: { label: "not answered", tone: "danger" },
};

function GoalCoverageBadge({ coverage }: { coverage: GoalCoverage }) {
  const badge = COVERAGE_BADGE[coverage.verdict];
  return (
    <span
      title={
        coverage.missing.length === 0
          ? "Whether the deliverable answers the goal, graded separately from citation accuracy"
          : `Missing: ${coverage.missing.join("; ")}`
      }
    >
      <Chip tone={badge.tone}>{badge.label}</Chip>
    </span>
  );
}

function ModelChip({ entry }: { entry: ModelMixEntry }) {
  return (
    <Chip className={entry.fellBackFrom && entry.calls === 0 ? "text-text-subtle" : ""}>
      <span className="truncate">
        {entry.provider} · {entry.model}
      </span>
      {entry.calls > 0 ? <span className="text-text-subtle">×{entry.calls}</span> : null}
      {entry.viaFallback ? (
        <span title="Served after a fallback" className="text-warning">
          ↺<span className="sr-only">, served after a fallback</span>
        </span>
      ) : null}
      {entry.fellBackFrom && entry.calls === 0 ? (
        <span className="sr-only">, skipped by a fallback</span>
      ) : null}
    </Chip>
  );
}

export function RunTopBar({
  view,
  now,
  onStop,
  stopping,
  stopError,
  runId,
  actions,
  replaying = false,
}: {
  runId: string;
  view: ReadyView;
  now: number;
  onStop: () => void;
  stopping: boolean;
  stopError: string | null;
  actions?: ReactNode;
  replaying?: boolean;
}) {
  const status =
    (view.outcome === null ? undefined : OUTCOME_LABEL[view.outcome.kind]) ??
    STATUS[view.state.status];
  const cost = costLabel(view.usage.costMicroUsd, view.providers);
  const elapsed = elapsedMs(view.createdAt, view.finishedAt, now);
  const active = view.outcome === null && !replaying;

  return (
    <div data-print="hide" className="border-b border-border">
      <div className="page flex flex-col gap-6 py-6 sm:py-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-text-muted">{missionLabel(view.missionId)}</span>
              <Chip tone={status.tone}>
                {active ? <LiveDot /> : null}
                {status.label}
              </Chip>
              {view.execution === "simulated" ? (
                <Chip tone="warning">Simulated · no research, no model calls</Chip>
              ) : null}
              {replaying ? <Chip tone="accent">Replay</Chip> : null}
            </div>
            <h1 className="min-w-0 font-serif text-display-sm tracking-display text-balance break-words text-text">
              {view.target ?? "unknown target"}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {stopError === null ? null : (
              <span role="alert" className="text-xs text-danger">
                {stopError}
              </span>
            )}
            {actions}
            <Link href={`/runs/${runId}/trace`} className={actionButton}>
              Trace
            </Link>
            {active ? (
              <button
                type="button"
                onClick={onStop}
                disabled={stopping}
                className={cn(actionButton, "hover:text-danger")}
              >
                {stopping ? (
                  <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Square className="size-3 fill-current" aria-hidden="true" />
                )}
                {stopping ? "Stopping…" : "Stop"}
              </button>
            ) : null}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-4 lg:flex lg:flex-wrap lg:gap-x-8">
          <Metric label="Elapsed">
            <time dateTime={`PT${Math.floor(elapsed / 1000)}S`}>{formatDuration(elapsed)}</time>
          </Metric>
          <Metric label="Steps">
            {view.stepsDone}/{view.steps.length === 0 ? "–" : view.steps.length}
          </Metric>
          <Metric label="Tokens in / out / cached">
            {formatTokens(view.usage.inputTokens)} / {formatTokens(view.usage.outputTokens)} /{" "}
            {formatTokens(view.usage.cachedTokens)}
          </Metric>
          <Metric label="Cost">
            {cost.amount}
            {cost.note === null ? null : (
              <Chip tone={cost.note === "free tier" ? "success" : "neutral"}>{cost.note}</Chip>
            )}
          </Metric>
          <Metric label="Cache hit">
            {view.usage.cacheHitRate === null ? (
              <span className="text-text-subtle" title="No provider reported cached tokens">
                n/a
              </span>
            ) : (
              `${Math.round(view.usage.cacheHitRate * 100)}%`
            )}
          </Metric>
          <Metric label="Lanes">
            {view.lanes.filter((lane) => lane.role !== null).length}
            {view.lanes.some((lane) => lane.status === "running" && lane.role !== null) ? (
              <span className="text-xs text-accent">
                {
                  view.lanes.filter((lane) => lane.status === "running" && lane.role !== null)
                    .length
                }{" "}
                live
              </span>
            ) : null}
          </Metric>
          <Metric label="Citation accuracy">
            <CitationBadge metric={view.citation} />
          </Metric>
          {view.goalCoverage === undefined ? null : (
            <Metric label="Goal coverage">
              <GoalCoverageBadge coverage={view.goalCoverage} />
            </Metric>
          )}
          <Metric label="Models" className="col-span-2 sm:col-span-4 lg:col-span-1">
            {view.modelMix.length === 0 ? (
              <span className="text-text-subtle">none yet</span>
            ) : (
              view.modelMix.map((entry) => (
                <ModelChip key={`${entry.provider}:${entry.model}`} entry={entry} />
              ))
            )}
          </Metric>
        </dl>
      </div>
    </div>
  );
}
