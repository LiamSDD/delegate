"use client";

import { ListTree, RefreshCw, RotateCcw, Square } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import type { GoalCoverage } from "@delegate/runtime";

import { PageHeader, Stat } from "@/components/ui/page";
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

import { actionButton, Chip, LiveDot, type Tone, toneText } from "./primitives";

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

export const METRIC_GRID = "grid grid-cols-2 gap-3 @xl:grid-cols-4 @5xl:grid-cols-8";

export const METRIC_CARD = "p-3 @xl:p-4";

function NotAvailable({ title }: { title?: string }) {
  return (
    <span className="text-text-subtle" title={title}>
      n/a
    </span>
  );
}

function citationTone(metric: CitationMetric): Tone {
  if (metric.kind === "resolved") return metric.resolved === metric.total ? "success" : "warning";
  const value = Math.round(metric.value * 100);
  return value >= 90 ? "success" : value >= 75 ? "neutral" : "warning";
}

function CitationStat({ metric }: { metric: CitationMetric | null }) {
  if (metric === null)
    return <Stat label="Citations" value={<NotAvailable />} className={METRIC_CARD} />;
  const tone = citationTone(metric);
  if (metric.kind === "reported")
    return (
      <Stat
        label="Citations"
        value={<span className={toneText[tone]}>{Math.round(metric.value * 100)}%</span>}
        hint={metric.checked === null ? "accuracy" : `accuracy · ${metric.checked} checked`}
        className={METRIC_CARD}
      />
    );
  return (
    <Stat
      label="Citations"
      value={
        <span
          className={toneText[tone]}
          title="Citations that resolve to a fetched source; the critic's accuracy was not reported"
        >
          {metric.resolved}/{metric.total}
        </span>
      }
      hint="resolved"
      className={METRIC_CARD}
    />
  );
}

const COVERAGE_BADGE: Record<GoalCoverage["verdict"], { label: string; tone: Tone }> = {
  answered: { label: "answered", tone: "success" },
  partly: { label: "partly", tone: "warning" },
  not_answered: { label: "not answered", tone: "danger" },
};

function GoalCoverageValue({ coverage }: { coverage: GoalCoverage }) {
  const badge = COVERAGE_BADGE[coverage.verdict];
  return (
    <span
      className={toneText[badge.tone]}
      title={
        coverage.missing.length === 0
          ? "Whether the deliverable answers the goal, graded separately from citation accuracy"
          : `Missing: ${coverage.missing.join("; ")}`
      }
    >
      {badge.label}
    </span>
  );
}

function ModelChip({ entry }: { entry: ModelMixEntry }) {
  return (
    <Chip className={entry.fellBackFrom && entry.calls === 0 ? "text-text-subtle" : ""}>
      <span className="truncate" title={`${entry.provider} · ${entry.model}`}>
        {entry.provider} · {entry.model}
      </span>
      {entry.calls > 0 ? <span className="text-text-subtle">×{entry.calls}</span> : null}
      {entry.viaFallback ? (
        <span title="Served after a fallback" className="inline-flex text-warning">
          <RotateCcw className="size-3" aria-hidden="true" />
          <span className="sr-only">, served after a fallback</span>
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
  const agentLanes = view.lanes.filter((lane) => lane.role !== null);
  const liveLanes = agentLanes.filter((lane) => lane.status === "running").length;
  const coverage = view.goalCoverage;

  return (
    <div data-print="hide" className="flex flex-col gap-6">
      <PageHeader
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-text-muted">{missionLabel(view.missionId)}</span>
            <Chip tone={status.tone}>
              {active ? <LiveDot /> : null}
              {status.label}
            </Chip>
            {view.execution === "simulated" ? (
              <Chip tone="warning">Simulated · no research, no model calls</Chip>
            ) : null}
            {replaying ? <Chip tone="accent">Replay</Chip> : null}
          </span>
        }
        title={view.target ?? "unknown target"}
        actions={
          <>
            {stopError === null ? null : (
              <span role="alert" className="basis-full text-xs text-danger md:basis-auto">
                {stopError}
              </span>
            )}
            {actions}
            <Link href={`/runs/${runId}/trace`} className={actionButton}>
              <ListTree aria-hidden="true" />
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
          </>
        }
      />
      <section aria-label="Run metrics" className="@container">
        <div className={cn(METRIC_GRID, "stagger")}>
          <Stat
            label="Elapsed"
            value={
              <time dateTime={`PT${Math.floor(elapsed / 1000)}S`}>{formatDuration(elapsed)}</time>
            }
            className={METRIC_CARD}
          />
          <Stat
            label="Steps"
            value={`${view.stepsDone}/${view.steps.length === 0 ? "–" : view.steps.length}`}
            className={METRIC_CARD}
          />
          <Stat
            label="Tokens in / out"
            value={`${formatTokens(view.usage.inputTokens)} / ${formatTokens(view.usage.outputTokens)}`}
            hint={`${formatTokens(view.usage.cachedTokens)} cached`}
            className={cn(METRIC_CARD, "col-span-2")}
          />
          <Stat
            label="Cost"
            value={cost.amount}
            hint={
              cost.note === null ? undefined : (
                <Chip
                  tone={cost.note === "free tier" ? "success" : "neutral"}
                  className="h-auto py-0.5 whitespace-normal"
                >
                  {cost.note}
                </Chip>
              )
            }
            className={METRIC_CARD}
          />
          <Stat
            label="Cache hit"
            value={
              view.usage.cacheHitRate === null ? (
                <NotAvailable title="No provider reported cached tokens" />
              ) : (
                `${Math.round(view.usage.cacheHitRate * 100)}%`
              )
            }
            className={METRIC_CARD}
          />
          <Stat
            label="Lanes"
            value={agentLanes.length}
            hint={
              liveLanes > 0 ? (
                <span className="flex items-center gap-1.5 text-accent">
                  <LiveDot />
                  {liveLanes} live
                </span>
              ) : undefined
            }
            className={METRIC_CARD}
          />
          <CitationStat metric={view.citation} />
          {coverage === undefined ? null : (
            <Stat
              label="Goal coverage"
              value={<GoalCoverageValue coverage={coverage} />}
              className={METRIC_CARD}
            />
          )}
          <div
            className={cn(
              "card flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3",
              coverage === undefined ? "col-span-full" : "@xl:col-span-3 @5xl:col-span-7",
            )}
          >
            <span className="eyebrow">Models</span>
            {view.modelMix.length === 0 ? (
              <span className="text-sm text-text-subtle">none yet</span>
            ) : (
              <span className="flex min-w-0 flex-wrap gap-1.5">
                {view.modelMix.map((entry) => (
                  <ModelChip key={`${entry.provider}:${entry.model}`} entry={entry} />
                ))}
              </span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
