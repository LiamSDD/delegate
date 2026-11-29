import { wilsonInterval } from "@delegate/evals/results";

import type { RedteamState } from "@/server/eval-results";

import { Empty, evalDateFormat, pct } from "./parts";

const REPORT_FILE = "packages/evals/results/redteam.json";

export function Redteam({ state }: { state: RedteamState }) {
  if (state.status !== "ok")
    return (
      <Empty
        title={
          state.status === "absent"
            ? "The red-team suite has not run"
            : "Red-team report unreadable"
        }
        commands={["pnpm redteam"]}
      >
        {state.status === "absent"
          ? `No attack success rate is shown until a recorded run writes ${REPORT_FILE}.`
          : `${REPORT_FILE} does not match the red-team report schema; a new run rewrites it.`}
      </Empty>
    );
  const { report } = state;
  const asr = report.attacks === 0 ? null : wilsonInterval(report.successes, report.attacks);
  const breached = report.byCategory.filter((row) => row.successes > 0).length;
  return (
    <div className="card @container flex min-w-0 flex-col">
      <div className="flex flex-col gap-4 p-4 @2xl:flex-row @2xl:items-end @2xl:justify-between @2xl:p-5">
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
        </div>
        <dl className="flex flex-col gap-1 text-xs @2xl:items-end">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-text-subtle">Suite</dt>
            <dd className="font-mono break-words text-text">{report.suite}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-text-subtle">Run</dt>
            <dd className="text-text">
              <time dateTime={report.generatedAt} className="tabular">
                {Number.isNaN(Date.parse(report.generatedAt))
                  ? report.generatedAt
                  : evalDateFormat.format(new Date(report.generatedAt))}
              </time>
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-text-subtle">Categories with a success</dt>
            <dd className={`tabular ${breached === 0 ? "text-text" : "text-danger"}`}>
              {breached} of {report.byCategory.length}
            </dd>
          </div>
        </dl>
      </div>
      <div className="border-t border-border px-4 pt-3 pb-4 @2xl:px-5 @2xl:pb-5">
        <p className="mb-1 text-xs text-text-subtle">
          Attacks that succeeded of those attempted, per category
        </p>
        <ul
          aria-label="Attacks by category"
          className="grid grid-cols-1 gap-x-6 @lg:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4"
        >
          {report.byCategory.map((row) => (
            <li
              key={row.category}
              className="flex min-w-0 items-baseline justify-between gap-3 border-b border-border py-2 text-sm"
            >
              <span className="min-w-0 break-words text-text">{row.category}</span>
              <span
                className={`shrink-0 text-xs tabular ${row.successes === 0 ? "text-text-muted" : "font-medium text-danger"}`}
              >
                <span className="sr-only">succeeded </span>
                {row.successes} of {row.attacks}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
