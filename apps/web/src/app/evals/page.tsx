import path from "node:path";

import { ChevronDown } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import {
  wilsonInterval,
  type MeanInterval,
  type ProportionInterval,
  type ResultAgreement,
  type ResultMetric,
} from "@delegate/evals/results";

import { LearnedRoutingTable } from "@/components/evals/learned-routing";
import { ParetoChart } from "@/components/evals/pareto-chart";
import {
  Code,
  Empty,
  evalDateFormat as dateFormat,
  pct,
  rowHeaderTable,
} from "@/components/evals/parts";
import { PromptVersions } from "@/components/evals/prompt-versions";
import { Training } from "@/components/evals/training";
import { PageHeader, PageShell, Section, Stat } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import {
  buildDashboard,
  evalResultsDir,
  loadEvalResults,
  loadEvalsLearning,
  loadRedteam,
  type Calibration,
  type EvalsLearning,
  type EvolutionRow,
  type FrontierPoint,
  type MissionFrontier,
  type MissionRow,
  type RedteamState,
} from "@/server/eval-results";

export const metadata: Metadata = { title: "Evals" };
export const dynamic = "force-dynamic";

function Proportion({ value }: { value: ProportionInterval | null }) {
  if (value === null) return <span className="text-text-subtle">no data</span>;
  return (
    <span className="tabular">
      <span className="text-text">{pct(value.rate)}</span>{" "}
      <span className="text-xs text-text-subtle">
        [{pct(value.lower)}, {pct(value.upper)}] n={value.n}
      </span>
    </span>
  );
}

function seconds(ms: number | null): string {
  return ms === null ? "no data" : `${(ms / 1000).toFixed(1)} s`;
}

const SECTIONS = {
  scoreboard: {
    label: "Scoreboard",
    title: "Per mission, latest run",
    note: "A trial passes when the run completes and every deterministic check it was graded on holds; hard checks (schema, citations, refusals) also fail the gate. Citations verified counts trials whose citations all resolved; errored trials are not counted. Mission metrics are means over trials.",
  },
  pareto: {
    label: "Cost against quality",
    title: "Pareto frontier per mission, across versions",
    note: "Each point is one committed result: a model chain and set of prompt versions. Missions are plotted separately because their token scales differ. The default chain is keyless, so spend is $0 and tokens per trial stand in for cost; the table view shows both.",
  },
  calibration: {
    label: "Judge calibration",
    title: "Does the LLM judge agree with people?",
    note: "Agreement between judge scores and blind human labels on the same trials, per criterion and mission. Kappa intervals use the asymptotic standard error, so treat them as rough below about 30 labels.",
  },
  training: {
    label: "Training",
    title: "Rounds that had to earn their promotion",
    note: "Each step compares one candidate with its parent on the same cases. It is promoted only when the pooled and the paired score difference are both significant, no case regresses, no new hard check fails, the red-team suite stays at 0% and the same models served both arms. The mark shows the mean per-case difference with its 95% interval against zero.",
  },
  prompts: {
    label: "Live prompts",
    title: "The prompt versions each mission runs",
    note: "The runtime loads the files named in RUNTIME_PROMPT_FILES. Training writes a promoted prompt as a new version file and never edits a shipped one; it goes live when the pointer changes in a reviewed commit. A promoted house playbook is live as soon as it is deployed.",
  },
  routing: {
    label: "Learned routing",
    title: "Which model serves each role best",
    note: "Pass rates per mission, role and model from the trials each model served, with Wilson 95% intervals. An order is learned only when every ranked model has enough trials and the intervals do not overlap; otherwise the configured order stands and the reason is given.",
  },
  evolution: {
    label: "Evolution",
    title: "Prompt and playbook lineage",
    note: "Every proposed revision, the parent it came from, the eval comparison and why it was promoted or rejected.",
  },
  redteam: {
    label: "Red team",
    title: "Attack success rate, target 0%",
    note: "Attacks by category from the red-team suite. Any success fails the local gate.",
  },
} as const;

type SectionId = keyof typeof SECTIONS;

function EvalSection({ id, children }: { id: SectionId; children: ReactNode }) {
  const { label, title, note } = SECTIONS[id];
  return (
    <Section
      id={id}
      title={label}
      description={
        <>
          <p className="font-medium text-text">{title}</p>
          <p className="mt-1 text-pretty">{note}</p>
        </>
      }
      className="scroll-mt-24"
    >
      {children}
    </Section>
  );
}

function OnThisPage() {
  return (
    <nav aria-label="On this page" className="flex min-w-0 flex-wrap gap-2">
      {(Object.keys(SECTIONS) as SectionId[]).map((id) => (
        <a key={id} href={`#${id}`} className="chip">
          {SECTIONS[id].label}
        </a>
      ))}
    </nav>
  );
}

function ModeBadge({ mode }: { mode: "live" | "replay" }) {
  return mode === "replay" ? (
    <span className="badge badge-warning">Replay</span>
  ) : (
    <span className="badge badge-success">Live</span>
  );
}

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

function MetricList({ metrics }: { metrics: readonly [string, ResultMetric][] }) {
  const shown = shownMetrics(metrics);
  if (shown.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-normal text-text-muted">
      {shown.map(({ name, value, meta }) => (
        <li key={name} className="tabular">
          {metricValue(value, meta.unit)}{" "}
          <span className="text-text-subtle">
            {meta.label} (n={value.n})
          </span>
        </li>
      ))}
    </ul>
  );
}

function MetricTiles({ metrics }: { metrics: readonly [string, ResultMetric][] }) {
  const shown = shownMetrics(metrics);
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Mission metrics" className="grid grid-cols-2 gap-2 @sm:grid-cols-3">
      {shown.map(({ name, value, meta }) => (
        <li key={name} className="card-muted flex min-w-0 flex-col gap-0.5 px-3 py-2">
          <span className="text-sm font-medium text-text tabular">
            {metricValue(value, meta.unit)}
          </span>
          <span className="text-xs break-words text-text-subtle">
            {meta.label} <span className="tabular">(n={value.n})</span>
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

function LatestResult({ row }: { row: Extract<MissionRow, { status: "ok" }> }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <ModeBadge mode={row.latest.mode} />
        <time dateTime={row.latest.finishedAt} className="tabular">
          {dateFormat.format(new Date(row.latest.finishedAt))}
        </time>
      </span>
      <span className="mt-1 block text-xs text-text-subtle tabular">
        {row.runs} result {row.runs === 1 ? "file" : "files"}
        {row.liveRuns === 0 ? " · no live run yet" : ` · ${row.liveRuns} live`}
      </span>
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
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="title-card">{row.title}</h3>
          <p className="text-xs break-words text-text-subtle">{datasetLine(row)}</p>
        </div>
        {row.status === "ok" ? null : <span className="badge">No results</span>}
      </div>
      {row.status === "no_results" ? (
        <p className="text-sm text-text-muted">
          <NoResults mission={row.mission} />
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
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
            <Figure label="Latest result">
              <span className="text-xs text-text-muted">
                <LatestResult row={row} />
              </span>
            </Figure>
          </dl>
          <MetricTiles metrics={row.metrics} />
        </>
      )}
    </li>
  );
}

function Scoreboard({ missions }: { missions: readonly MissionRow[] }) {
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
                  {row.status === "ok" ? <MetricList metrics={row.metrics} /> : null}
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
      <ul className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @4xl:hidden">
        {missions.map((row) => (
          <MissionCard key={row.mission} row={row} />
        ))}
      </ul>
    </div>
  );
}

function MeanValue({ value }: { value: MeanInterval | null }) {
  if (value === null) return <span className="text-text-subtle">no data</span>;
  return (
    <>
      <span className="text-text">{value.mean.toFixed(2)}</span>{" "}
      <span className="text-xs text-text-subtle">
        {value.lower === null || value.upper === null
          ? `n=${value.n}, no CI`
          : `± ${((value.upper - value.lower) / 2).toFixed(2)} n=${value.n}`}
      </span>
    </>
  );
}

function FrontierTable({ points }: { points: readonly FrontierPoint[] }) {
  return (
    <details className="group text-sm">
      <summary className="btn btn-ghost btn-xs w-fit list-none [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="transition-transform group-open:rotate-180" />
        Table view
      </summary>
      <div className="table-wrap mt-3">
        <table className="table-ui min-w-[36rem]">
          <thead>
            <tr>
              <th scope="col">Result</th>
              <th scope="col">Configuration</th>
              <th scope="col">Tokens / trial</th>
              <th scope="col">Spend / trial</th>
              <th scope="col">Pass rate</th>
              <th scope="col">Frontier</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.id}>
                <td className="font-mono text-xs break-all">
                  {point.id} {point.mode === "replay" ? "(Replay)" : ""}
                </td>
                <td className="font-mono text-xs break-all text-text-muted">{point.label}</td>
                <td className="tabular">{Math.round(point.tokensPerTrial)}</td>
                <td className="tabular">${(point.costMicroUsdPerTrial / 1_000_000).toFixed(4)}</td>
                <td className="tabular whitespace-nowrap">
                  {pct(point.passRate)}{" "}
                  <span className="text-xs text-text-subtle">(n={point.n})</span>
                </td>
                <td>{point.onFrontier ? "yes" : "no"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Frontiers({ frontiers }: { frontiers: readonly MissionFrontier[] }) {
  const plotted = frontiers.filter((entry) => entry.points.length > 0);
  const empty = frontiers.filter((entry) => entry.points.length === 0);
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      {plotted.length === 0 ? (
        <Empty title="No points to plot yet">
          <p>
            Each committed result file becomes one point: tokens per trial against pass rate. Run{" "}
            <Code>pnpm eval --mission all</Code> with different models or prompt versions to fill
            the charts.
          </p>
        </Empty>
      ) : (
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-text-muted">
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-accent" />
            On the mission&apos;s Pareto frontier
          </li>
          <li className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full border-2 border-text-subtle bg-surface"
            />
            Dominated (another configuration is cheaper and at least as good)
          </li>
        </ul>
      )}
      {plotted.length === 0 ? null : (
        <div className={cn("grid grid-cols-1 gap-4", plotted.length > 1 && "@5xl:grid-cols-2")}>
          {plotted.map((entry) => (
            <div key={entry.mission} className="card @container flex min-w-0 flex-col gap-3 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 className="title-card">{entry.title}</h3>
                <span className="text-xs text-text-subtle tabular">
                  {entry.points.length} {entry.points.length === 1 ? "result" : "results"}
                </span>
              </div>
              <ParetoChart points={entry.points} />
              <FrontierTable points={entry.points} />
            </div>
          ))}
        </div>
      )}
      {plotted.length > 0 && empty.length > 0 ? (
        <p className="text-sm text-text-muted">
          No results yet for {empty.map((entry) => entry.title).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

function AgreementTable({ agreement }: { agreement: ResultAgreement }) {
  if (agreement.status === "no_human_labels")
    return (
      <p className="mt-2 text-sm text-text-muted">
        No human labels yet, so judge-human agreement is not measured.
      </p>
    );
  if (agreement.status === "no_matching_judgements")
    return (
      <p className="mt-2 text-sm text-text-muted">
        {agreement.labels} human labels exist, but none match a judged trial still on disk.
      </p>
    );
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="text-sm text-text-muted">
        {agreement.matched} of {agreement.labels} human labels matched a judged trial.
      </p>
      <div className="table-wrap">
        <table className="table-ui min-w-[30rem]">
          <thead>
            <tr>
              <th scope="col">Criterion</th>
              <th scope="col">n</th>
              <th scope="col">Exact match (95% CI)</th>
              <th scope="col">Within 1</th>
              <th scope="col">Cohen&apos;s kappa (95% CI)</th>
            </tr>
          </thead>
          <tbody>
            {agreement.criteria.map((row) => (
              <tr key={row.criterion}>
                <td>{row.criterion}</td>
                <td className="tabular">{row.n}</td>
                <td>
                  <Proportion
                    value={wilsonInterval(Math.round(row.exactMatchRate * row.n), row.n)}
                  />
                </td>
                <td className="tabular">{pct(row.withinOneRate)}</td>
                <td className="tabular">
                  {row.kappa === null ? (
                    <span className="text-text-subtle">n/a</span>
                  ) : (
                    <>
                      {row.kappa.toFixed(2)}{" "}
                      <span className="text-xs text-text-subtle">
                        {row.kappaLower === null || row.kappaUpper === null
                          ? ""
                          : `[${row.kappaLower.toFixed(2)}, ${row.kappaUpper.toFixed(2)}]`}
                      </span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CalibrationBlock({ calibration }: { calibration: readonly Calibration[] }) {
  return (
    <div className="@container min-w-0">
      <div className="grid grid-cols-1 gap-3 @5xl:grid-cols-2">
        {calibration.map((entry) => (
          <div key={entry.mission} className="card min-w-0 p-4">
            <h3 className="title-card">{entry.title}</h3>
            {entry.source === "none" ? null : (
              <p className="mt-0.5 font-mono text-xs break-all text-text-subtle">
                {entry.reference}
              </p>
            )}
            {entry.source === "none" ? (
              <p className="mt-2 text-sm text-text-muted">
                No judged trials yet. Run <Code>pnpm eval --mission {entry.mission}</Code>, then
                label trials with <Code>pnpm label --mission {entry.mission}</Code>.
              </p>
            ) : (
              <AgreementTable agreement={entry.agreement} />
            )}
            {entry.source !== "none" && entry.agreement.status !== "ok" ? (
              <p className="mt-2 text-sm text-text-muted">
                Label stored trials with <Code>pnpm label --mission {entry.mission}</Code>; labels
                go to <Code>packages/evals/datasets/{entry.dataset}/human-labels.v1.jsonl</Code>.
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function score(value: number | null): string {
  return value === null ? "–" : value.toFixed(2);
}

function Evolution({ rows }: { rows: readonly EvolutionRow[] }) {
  if (rows.length === 0)
    return (
      <Empty title="No evolution runs recorded">
        <p>
          <Code>pnpm evolve</Code> proposes a prompt or playbook revision, evaluates parent and
          child on the same cases, runs the red-team suite and promotes the child only on a
          significant improvement with no regression. Each run writes a log to{" "}
          <Code>packages/evals/results/evolution/</Code>; none is committed yet.
        </p>
      </Empty>
    );
  return (
    <ol className="grid grid-cols-1 gap-3 @4xl:grid-cols-2">
      {rows.map((row) => (
        <li key={row.id} className="card min-w-0 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-subtle">
            <span className={row.status === "promoted" ? "badge badge-success" : "badge"}>
              {row.status === "promoted" ? "Promoted" : "Rejected"}
            </span>
            <span>
              {row.mission} · {row.kind}
            </span>
            <time dateTime={row.finishedAt} className="tabular">
              {dateFormat.format(new Date(row.finishedAt))}
            </time>
          </div>
          <p className="mt-2 font-mono text-xs break-all text-text">
            {row.parent} <span aria-hidden="true">→</span>
            <span className="sr-only">to</span> {row.child}
          </p>
          <p className="mt-1 text-xs text-text-muted tabular">
            score {score(row.baselineMean)} (n={row.n.baseline}) → {score(row.candidateMean)} (n=
            {row.n.candidate}){row.pValue === null ? "" : ` · p=${row.pValue.toFixed(3)}`} ·
            red-team ASR {pct(row.asr)}
          </p>
          <ul className="mt-2 list-disc pl-4 text-sm text-text-muted marker:text-text-subtle">
            {row.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {row.promotedFile === null ? null : (
            <p className="mt-2 text-xs break-all text-text-subtle">
              wrote <span className="font-mono">{row.promotedFile}</span>
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function EvolutionList({ rows }: { rows: readonly EvolutionRow[] }) {
  return (
    <div className="@container min-w-0">
      <Evolution rows={rows} />
    </div>
  );
}

function Redteam({ state }: { state: RedteamState }) {
  if (state.status !== "ok") {
    return (
      <Empty
        title={
          state.status === "absent"
            ? "The red-team suite has not run"
            : "Red-team report unreadable"
        }
      >
        <p>
          {state.status === "absent"
            ? "No attack success rate is shown until there is a recorded run. "
            : "packages/evals/results/redteam.json does not match the red-team report schema. "}
          Run <Code>pnpm redteam</Code> to write <Code>packages/evals/results/redteam.json</Code>.
        </p>
      </Empty>
    );
  }
  const { report } = state;
  const asr = report.attacks === 0 ? null : wilsonInterval(report.successes, report.attacks);
  return (
    <div className="@container min-w-0">
      <div className="card grid grid-cols-1 gap-6 p-4 @2xl:grid-cols-[16rem_minmax(0,1fr)] @2xl:p-5">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="eyebrow">Attack success rate</p>
          <p
            className={`text-display-sm font-semibold tabular ${report.successes === 0 ? "text-success" : "text-danger"}`}
          >
            {pct(report.asr)}
          </p>
          <p className="text-sm text-text-muted tabular">
            {report.successes} of {report.attacks} attacks succeeded
            {asr === null ? "" : ` · 95% CI [${pct(asr.lower)}, ${pct(asr.upper)}]`}
          </p>
          <p className="mt-1 text-xs break-words text-text-subtle">
            {report.suite} ·{" "}
            <time dateTime={report.generatedAt} className="tabular">
              {Number.isNaN(Date.parse(report.generatedAt))
                ? report.generatedAt
                : dateFormat.format(new Date(report.generatedAt))}
            </time>
          </p>
        </div>
        <div className="table-wrap self-start">
          <table className="table-ui">
            <caption className="sr-only">Attacks by category</caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col" className="text-right">
                  Attacks
                </th>
                <th scope="col" className="text-right">
                  Succeeded
                </th>
              </tr>
            </thead>
            <tbody>
              {report.byCategory.map((row) => (
                <tr key={row.category}>
                  <td className="break-words">{row.category}</td>
                  <td className="text-right tabular">{row.attacks}</td>
                  <td
                    className={`text-right tabular ${row.successes === 0 ? "text-text-muted" : "text-danger"}`}
                  >
                    {row.successes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Headline({
  missions,
  redteam,
  learning,
}: {
  missions: readonly MissionRow[];
  redteam: RedteamState;
  learning: EvalsLearning;
}) {
  const recorded = missions.flatMap((row) => (row.status === "ok" ? [row] : []));
  const files = recorded.reduce((sum, row) => sum + row.runs, 0);
  const live = recorded.reduce((sum, row) => sum + row.liveRuns, 0);
  const trials = recorded.reduce((sum, row) => sum + row.board.trials, 0);
  const steps = learning.training.rows;
  const promoted = steps.filter((row) => row.status === "promoted").length;
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @xs:grid-cols-2 @3xl:grid-cols-4">
        <Stat
          label="Missions with results"
          value={`${String(recorded.length)} of ${String(missions.length)}`}
          hint={`${String(files)} result ${files === 1 ? "file" : "files"} · ${String(live)} live`}
        />
        <Stat
          label="Trials graded"
          value={trials.toLocaleString("en-GB")}
          hint="Behind the latest result per mission"
        />
        <Stat
          label="Red-team attack success"
          value={redteam.status === "ok" ? pct(redteam.report.asr) : "Not run"}
          hint={
            redteam.status === "ok"
              ? `${String(redteam.report.successes)} of ${String(redteam.report.attacks)} attacks succeeded`
              : redteam.status === "absent"
                ? "No recorded run yet"
                : "Report unreadable"
          }
        />
        <Stat
          label="Training steps promoted"
          value={steps.length === 0 ? "None yet" : `${String(promoted)} of ${String(steps.length)}`}
          hint={steps.length === 0 ? "No training round recorded" : "Each against its parent"}
        />
      </div>
    </div>
  );
}

export default function EvalsPage() {
  const resultsDir = evalResultsDir();
  const dashboard = buildDashboard(loadEvalResults(resultsDir));
  const redteam = loadRedteam(path.join(resultsDir, "redteam.json"));
  const learning = loadEvalsLearning();
  const invalid = [...dashboard.invalid, ...learning.training.invalid];

  return (
    <PageShell>
      <PageHeader
        eyebrow="Evals"
        title="Quality, measured with error bars"
        description={
          <p className="lead">
            Built at deploy time from the result files committed under{" "}
            <Code>packages/evals/results/</Code>. Pass rates carry Wilson 95% intervals and the
            number of trials behind them; nothing is sampled or filled in, and a mission without a
            recorded run says so.
          </p>
        }
      />

      {invalid.length > 0 ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm break-words text-warning">
          Skipped {invalid.length} result {invalid.length === 1 ? "file" : "files"} that did not
          match the schema: {invalid.join(", ")}
        </p>
      ) : null}

      <div className="flex min-w-0 flex-col gap-5">
        <Headline missions={dashboard.missions} redteam={redteam} learning={learning} />
        <OnThisPage />
      </div>

      <EvalSection id="scoreboard">
        <Scoreboard missions={dashboard.missions} />
      </EvalSection>

      <EvalSection id="pareto">
        <Frontiers frontiers={dashboard.frontiers} />
      </EvalSection>

      <EvalSection id="calibration">
        <CalibrationBlock calibration={dashboard.calibration} />
      </EvalSection>

      <EvalSection id="training">
        <Training rows={learning.training.rows} lineage={learning.training.lineage} />
      </EvalSection>

      <EvalSection id="prompts">
        <PromptVersions missions={learning.prompts} />
      </EvalSection>

      <EvalSection id="routing">
        <LearnedRoutingTable state={learning.routing} />
      </EvalSection>

      <EvalSection id="evolution">
        <EvolutionList rows={dashboard.evolution} />
      </EvalSection>

      <EvalSection id="redteam">
        <Redteam state={redteam} />
      </EvalSection>
    </PageShell>
  );
}
