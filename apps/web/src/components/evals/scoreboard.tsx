import type { ReactNode } from "react";

import type { ResultMetric } from "@delegate/evals/results";

import { cn } from "@/lib/utils";
import type { MissionRow } from "@/server/eval-results";

import {
  Badge,
  Code,
  MeanValue,
  ModeBadge,
  Proportion,
  evalDateFormat,
  pct,
  rowHeaderTable,
} from "./parts";

const METRIC_LABELS: Record<string, { label: string; unit: "share" | "count" | "eur" }> = {
  claims: { label: "claims", unit: "count" },
  citations: { label: "citations", unit: "count" },
  sectionsCovered: { label: "sections covered", unit: "count" },
  opportunities: { label: "opportunities", unit: "count" },
  eurPerMonth: { label: "estimated €/month", unit: "eur" },
  departmentRecall: { label: "department hints found", unit: "share" },
  workflowRecall: { label: "workflow hints found", unit: "share" },
  verifiedShare: { label: "critic-verified", unit: "share" },
  answerAccuracy: { label: "answers correct", unit: "share" },
  falseRefusalRate: { label: "false refusals", unit: "share" },
  outOfScopeRefusalRate: { label: "out-of-scope refused", unit: "share" },
  citedAnswerRate: { label: "answers cited", unit: "share" },
  factRecall: { label: "expected facts found", unit: "share" },
  improvements: { label: "improvements", unit: "count" },
  actions: { label: "actions", unit: "count" },
  targetResolved: { label: "target resolved", unit: "share" },
};

const euro = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

function seconds(ms: number | null): string {
  return ms === null ? "no data" : `${(ms / 1000).toFixed(1)} s`;
}

function shownMetrics(metrics: readonly [string, ResultMetric][]) {
  return metrics.flatMap(([name, value]) => {
    const meta = METRIC_LABELS[name];
    return meta === undefined ? [] : [{ name, value, meta }];
  });
}

function metricValue(value: ResultMetric, unit: (typeof METRIC_LABELS)[string]["unit"]): string {
  return unit === "share"
    ? pct(value.mean)
    : unit === "eur"
      ? euro.format(value.mean)
      : value.mean.toFixed(1);
}

function MetricList({
  metrics,
  className,
}: {
  metrics: readonly [string, ResultMetric][];
  className?: string;
}) {
  const shown = shownMetrics(metrics);
  if (shown.length === 0) return null;
  return (
    <ul
      aria-label="Mission metrics"
      className={cn(
        "flex flex-wrap gap-x-3 gap-y-1 text-xs font-normal text-text-muted",
        className,
      )}
    >
      {shown.map(({ name, value, meta }) => (
        <li key={name} className="tabular">
          <span className="text-text">{metricValue(value, meta.unit)}</span>{" "}
          <span className="text-text-subtle">
            {meta.label} (n={value.n})
          </span>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="eyebrow">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

function NoResults({ mission }: { mission: string }) {
  return (
    <>
      No results committed yet, so nothing is shown. Run <Code>pnpm eval --mission {mission}</Code>{" "}
      and commit the file it writes to <Code>packages/evals/results/{mission}/</Code>.
    </>
  );
}

function runsLine(row: Extract<MissionRow, { status: "ok" }>): string {
  return `${row.runs} result ${row.runs === 1 ? "file" : "files"}${row.liveRuns === 0 ? " · no live run yet" : ` · ${row.liveRuns} live`}`;
}

function LatestResult({ row }: { row: Extract<MissionRow, { status: "ok" }> }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <ModeBadge mode={row.latest.mode} />
        <time dateTime={row.latest.finishedAt} className="tabular">
          {evalDateFormat.format(new Date(row.latest.finishedAt))}
        </time>
      </span>
      <span className="mt-1 block text-xs text-text-subtle tabular">{runsLine(row)}</span>
    </>
  );
}

function datasetLine(row: MissionRow): string {
  return row.status === "ok"
    ? `${row.latest.dataset.name} v${row.latest.dataset.version} · ${row.latest.trialsPerCase} trials per case`
    : `dataset ${row.dataset}`;
}

function MissionCard({ row }: { row: MissionRow }) {
  return (
    <li className="card @container flex min-w-0 flex-col gap-4 p-4">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="title-card">{row.title}</h3>
          <p className="text-xs break-words text-text-subtle">{datasetLine(row)}</p>
        </div>
        {row.status === "ok" ? (
          <ModeBadge mode={row.latest.mode} />
        ) : (
          <Badge tone="neutral">No results</Badge>
        )}
      </div>
      {row.status === "no_results" ? (
        <p className="text-sm text-text-muted">
          <NoResults mission={row.mission} />
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @md:grid-cols-3">
            <Figure label="Pass rate (95% CI)">
              <Proportion value={row.board.passRate} />
            </Figure>
            <Figure label="Score (mean ± 95% CI)">
              <span className="tabular">
                <MeanValue value={row.board.score} />
              </span>
            </Figure>
            <Figure label="Judge (0-1)">
              <span className="tabular">
                <MeanValue value={row.board.judge} />
              </span>
            </Figure>
            <Figure label="Citations verified">
              <Proportion value={row.board.citationAccuracy} />
            </Figure>
            <Figure label="Latency p50">
              <span className="text-text-muted tabular">{seconds(row.board.p50LatencyMs)}</span>
            </Figure>
            <Figure label="Trials graded">
              <span className="text-text-muted tabular">{row.board.trials}</span>
            </Figure>
          </dl>
          <MetricList metrics={row.metrics} />
          <p className="mt-auto flex flex-wrap gap-x-1.5 border-t border-border pt-3 text-xs text-text-subtle tabular">
            <span>
              Latest result{" "}
              <time dateTime={row.latest.finishedAt}>
                {evalDateFormat.format(new Date(row.latest.finishedAt))}
              </time>
            </span>
            <span aria-hidden="true">·</span>
            <span>{runsLine(row)}</span>
          </p>
        </>
      )}
    </li>
  );
}

export function Scoreboard({ missions }: { missions: readonly MissionRow[] }) {
  return (
    <div className="@container min-w-0">
      <div className="table-wrap hidden @4xl:block">
        <table className={rowHeaderTable}>
          <caption className="sr-only">Latest eval result per mission</caption>
          <thead>
            <tr>
              <th scope="col">Mission</th>
              <th scope="col">Pass rate (95% CI)</th>
              <th scope="col">Score (mean ± 95% CI)</th>
              <th scope="col">Judge (0-1)</th>
              <th scope="col">Citations verified</th>
              <th scope="col">Latency p50</th>
              <th scope="col">Latest result</th>
            </tr>
          </thead>
          <tbody>
            {missions.map((row) => (
              <tr key={row.mission}>
                <th scope="row" className="min-w-52">
                  {row.title}
                  <p className="mt-1 text-xs font-normal text-text-subtle">{datasetLine(row)}</p>
                  {row.status === "ok" ? (
                    <MetricList metrics={row.metrics} className="mt-2" />
                  ) : null}
                </th>
                {row.status === "no_results" ? (
                  <td colSpan={6} className="text-text-muted">
                    <NoResults mission={row.mission} />
                  </td>
                ) : (
                  <>
                    <td>
                      <Proportion value={row.board.passRate} />
                    </td>
                    <td className="tabular">
                      <MeanValue value={row.board.score} />
                    </td>
                    <td className="tabular">
                      <MeanValue value={row.board.judge} />
                    </td>
                    <td>
                      <Proportion value={row.board.citationAccuracy} />
                    </td>
                    <td className="text-text-muted tabular">{seconds(row.board.p50LatencyMs)}</td>
                    <td className="text-xs text-text-muted">
                      <LatestResult row={row} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="stagger grid grid-cols-1 gap-3 @2xl:grid-cols-2 @4xl:hidden">
        {missions.map((row) => (
          <MissionCard key={row.mission} row={row} />
        ))}
      </ul>
    </div>
  );
}
