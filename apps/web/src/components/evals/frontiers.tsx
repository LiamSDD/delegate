import { ChevronDown } from "lucide-react";

import type { MissionFrontier } from "@/server/eval-results";

import { ParetoChart } from "./pareto-chart";
import { Empty, pct } from "./parts";

function FrontierTable({ frontiers }: { frontiers: readonly MissionFrontier[] }) {
  return (
    <details className="group/table text-sm">
      <summary className="btn btn-secondary btn-sm w-fit list-none [&::-webkit-details-marker]:hidden">
        <ChevronDown
          aria-hidden="true"
          className="transition-transform group-open/table:rotate-180"
        />
        Table view
      </summary>
      <div className="table-wrap mt-3 motion-safe:animate-fade-in">
        <table className="table-ui min-w-[44rem] [&_tbody:last-child_th]:border-b-0">
          <caption className="sr-only">Every plotted result per mission</caption>
          <thead>
            <tr>
              <th scope="col">Mission</th>
              <th scope="col">Result</th>
              <th scope="col">Configuration</th>
              <th scope="col">Tokens / trial</th>
              <th scope="col">Spend / trial</th>
              <th scope="col">Pass rate</th>
              <th scope="col">Frontier</th>
            </tr>
          </thead>
          {frontiers.map((entry) => (
            <tbody key={entry.mission} className="border-b border-border last:border-b-0">
              {entry.points.map((point, index) => (
                <tr key={point.id}>
                  {index === 0 ? (
                    <th scope="rowgroup" rowSpan={entry.points.length} className="w-40">
                      {entry.title}
                    </th>
                  ) : null}
                  <td className="font-mono text-xs break-all">
                    {point.id} {point.mode === "replay" ? "(Replay)" : ""}
                  </td>
                  <td className="font-mono text-xs break-all text-text-muted">{point.label}</td>
                  <td className="tabular">{Math.round(point.tokensPerTrial)}</td>
                  <td className="tabular">
                    ${(point.costMicroUsdPerTrial / 1_000_000).toFixed(4)}
                  </td>
                  <td className="tabular whitespace-nowrap">
                    {pct(point.passRate)}{" "}
                    <span className="text-xs text-text-subtle">(n={point.n})</span>
                  </td>
                  <td>{point.onFrontier ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </details>
  );
}

function Legend() {
  return (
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
  );
}

export function Frontiers({ frontiers }: { frontiers: readonly MissionFrontier[] }) {
  const plotted = frontiers.filter((entry) => entry.points.length > 0);
  const empty = frontiers.filter((entry) => entry.points.length === 0);
  if (plotted.length === 0)
    return (
      <Empty title="No points to plot yet" commands={["pnpm eval --mission all"]}>
        Each committed result file becomes one point, tokens per trial against pass rate, so run the
        missions with different models or prompt versions to fill the charts.
      </Empty>
    );
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <Legend />
      <ul className="stagger grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
        {plotted.map((entry) => (
          <li key={entry.mission} className="card @container flex min-w-0 flex-col gap-3 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="title-card">{entry.title}</h3>
              <span className="text-xs text-text-subtle tabular">
                {entry.points.length} {entry.points.length === 1 ? "result" : "results"}
              </span>
            </div>
            <ParetoChart points={entry.points} />
          </li>
        ))}
      </ul>
      {empty.length > 0 ? (
        <p className="text-sm text-text-muted">
          No results yet for {empty.map((entry) => entry.title).join(", ")}.
        </p>
      ) : null}
      <FrontierTable frontiers={plotted} />
    </div>
  );
}
