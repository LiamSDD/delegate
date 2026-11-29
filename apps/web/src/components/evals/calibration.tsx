import { wilsonInterval, type ResultAgreement } from "@delegate/evals/results";

import type { Calibration } from "@/server/eval-results";

import { Code, Proportion, pct, rowHeaderTable } from "./parts";

type Criterion = Extract<ResultAgreement, { status: "ok" }>["criteria"][number];

function Exact({ row }: { row: Criterion }) {
  return <Proportion value={wilsonInterval(Math.round(row.exactMatchRate * row.n), row.n)} />;
}

function Kappa({ row }: { row: Criterion }) {
  if (row.kappa === null) return <span className="text-text-subtle">n/a</span>;
  return (
    <>
      {row.kappa.toFixed(2)}{" "}
      <span className="text-xs text-text-subtle">
        {row.kappaLower === null || row.kappaUpper === null
          ? ""
          : `[${row.kappaLower.toFixed(2)}, ${row.kappaUpper.toFixed(2)}]`}
      </span>
    </>
  );
}

function criteriaOf(entry: Calibration): readonly Criterion[] {
  return entry.source !== "none" && entry.agreement.status === "ok" ? entry.agreement.criteria : [];
}

function Status({ entry }: { entry: Calibration }) {
  if (entry.source === "none")
    return (
      <p>
        No judged trials yet. Run <Code>pnpm eval --mission {entry.mission}</Code>, then label
        trials with <Code>pnpm label --mission {entry.mission}</Code>.
      </p>
    );
  const { agreement } = entry;
  if (agreement.status === "ok")
    return (
      <p>
        {agreement.matched} of {agreement.labels} human labels matched a judged trial.
      </p>
    );
  return (
    <>
      <p>
        {agreement.status === "no_human_labels"
          ? "No human labels yet, so judge-human agreement is not measured."
          : `${agreement.labels} human labels exist, but none match a judged trial still on disk.`}
      </p>
      <p className="mt-1">
        Label stored trials with <Code>pnpm label --mission {entry.mission}</Code>; labels go to{" "}
        <Code>packages/evals/datasets/{entry.dataset}/human-labels.v1.jsonl</Code>.
      </p>
    </>
  );
}

function Reference({ entry }: { entry: Calibration }) {
  if (entry.source === "none") return null;
  return (
    <p className="mt-0.5 font-mono text-xs font-normal break-all text-text-subtle">
      {entry.reference}
    </p>
  );
}

function CalibrationTable({ calibration }: { calibration: readonly Calibration[] }) {
  return (
    <div className="table-wrap">
      <table className={`${rowHeaderTable} min-w-[40rem] [&_tbody:last-child_th]:border-b-0`}>
        <caption className="sr-only">Judge agreement with human labels per mission</caption>
        <thead>
          <tr>
            <th scope="col">Mission</th>
            <th scope="col">Criterion</th>
            <th scope="col">n</th>
            <th scope="col">Exact match (95% CI)</th>
            <th scope="col">Within 1</th>
            <th scope="col">Cohen&apos;s kappa (95% CI)</th>
          </tr>
        </thead>
        {calibration.map((entry) => {
          const criteria = criteriaOf(entry);
          const mission = (
            <th scope="rowgroup" rowSpan={Math.max(1, criteria.length)} className="w-56">
              {entry.title}
              <Reference entry={entry} />
              {criteria.length > 0 ? (
                <div className="mt-1.5 text-xs font-normal text-text-muted">
                  <Status entry={entry} />
                </div>
              ) : null}
            </th>
          );
          return (
            <tbody key={entry.mission} className="border-b border-border last:border-b-0">
              {criteria.length === 0 ? (
                <tr>
                  {mission}
                  <td colSpan={5} className="text-text-muted text-pretty">
                    <Status entry={entry} />
                  </td>
                </tr>
              ) : (
                criteria.map((row, index) => (
                  <tr key={row.criterion}>
                    {index === 0 ? mission : null}
                    <td>{row.criterion}</td>
                    <td className="tabular">{row.n}</td>
                    <td>
                      <Exact row={row} />
                    </td>
                    <td className="tabular">{pct(row.withinOneRate)}</td>
                    <td className="tabular">
                      <Kappa row={row} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function CalibrationCard({ entry }: { entry: Calibration }) {
  const criteria = criteriaOf(entry);
  return (
    <li className="card @container flex min-w-0 flex-col gap-3 p-4">
      <div className="min-w-0">
        <h3 className="title-card">{entry.title}</h3>
        <Reference entry={entry} />
      </div>
      <div className="text-sm text-text-muted text-pretty">
        <Status entry={entry} />
      </div>
      {criteria.length === 0 ? null : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {criteria.map((row) => (
            <li key={row.criterion} className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
              <p className="text-sm font-medium break-words text-text">
                {row.criterion}{" "}
                <span className="text-xs font-normal text-text-subtle tabular">n={row.n}</span>
              </p>
              <dl className="grid grid-cols-1 gap-2 text-xs @xs:grid-cols-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-text-subtle">Exact match (95% CI)</dt>
                  <dd className="text-sm">
                    <Exact row={row} />
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-text-subtle">Within 1</dt>
                  <dd className="text-sm text-text tabular">{pct(row.withinOneRate)}</dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-text-subtle">Cohen&apos;s kappa (95% CI)</dt>
                  <dd className="text-sm text-text tabular">
                    <Kappa row={row} />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function CalibrationBlock({ calibration }: { calibration: readonly Calibration[] }) {
  return (
    <div className="@container min-w-0">
      <div className="hidden @2xl:block">
        <CalibrationTable calibration={calibration} />
      </div>
      <ul className="stagger grid grid-cols-1 gap-3 @lg:grid-cols-2 @2xl:hidden">
        {calibration.map((entry) => (
          <CalibrationCard key={entry.mission} entry={entry} />
        ))}
      </ul>
    </div>
  );
}
