import type { EvolutionRow } from "@/server/eval-results";

import { Badge, Code, Empty, evalDateFormat, pct } from "./parts";

function score(value: number | null): string {
  return value === null ? "–" : value.toFixed(2);
}

export function Evolution({ rows }: { rows: readonly EvolutionRow[] }) {
  if (rows.length === 0)
    return (
      <Empty title="No evolution runs recorded" commands={["pnpm evolve"]}>
        Each run writes a log to <Code>packages/evals/results/evolution/</Code>, and none is
        committed yet.
      </Empty>
    );
  return (
    <div className="@container min-w-0">
      <ol className="stagger grid grid-cols-1 gap-3 @4xl:grid-cols-2">
        {rows.map((row) => (
          <li key={row.id} className="card flex min-w-0 flex-col p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-subtle">
              <Badge tone={row.status === "promoted" ? "success" : "neutral"}>
                {row.status === "promoted" ? "Promoted" : "Rejected"}
              </Badge>
              <span>
                {row.mission} · {row.kind}
              </span>
              <time dateTime={row.finishedAt} className="tabular">
                {evalDateFormat.format(new Date(row.finishedAt))}
              </time>
            </div>
            <p className="mt-2.5 font-mono text-xs break-all text-text">
              {row.parent} <span aria-hidden="true">→</span>
              <span className="sr-only">to</span> {row.child}
            </p>
            <p className="mt-1 text-xs text-text-muted tabular">
              score {score(row.baselineMean)} (n={row.n.baseline}) <span aria-hidden="true">→</span>
              <span className="sr-only">to</span> {score(row.candidateMean)} (n=
              {row.n.candidate}){row.pValue === null ? "" : ` · p=${row.pValue.toFixed(3)}`} ·
              red-team ASR {pct(row.asr)}
            </p>
            <ul className="mt-3 list-disc pl-4 text-sm text-text-muted marker:text-text-subtle">
              {row.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            {row.promotedFile === null ? null : (
              <p className="mt-auto border-t border-border pt-2.5 text-xs break-all text-text-subtle">
                wrote <span className="font-mono">{row.promotedFile}</span>
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
