import type { RoutingState } from "@/server/eval-results";

import { Badge, Code, Empty, evalDateFormat, pct, rowHeaderTable } from "./parts";

function seconds(ms: number | null): string {
  return ms === null ? "no latency" : `trial p50 ${(ms / 1000).toFixed(1)} s`;
}

type Entry = Extract<RoutingState, { status: "ok" }>["routing"]["entries"][number];

const LEARN_COMMANDS = ["pnpm eval --mission all --trials 3", "pnpm route:learn"];

function Decision({ entry }: { entry: Entry }) {
  return entry.decision === "learned" ? (
    <Badge tone="success">Learned order</Badge>
  ) : (
    <Badge tone="neutral">Insufficient evidence</Badge>
  );
}

function Models({ entry }: { entry: Entry }) {
  if (entry.order.length === 0)
    return <span className="text-text-subtle">no attributed trial</span>;
  return (
    <ol className="flex flex-col gap-2">
      {entry.order.map((model, index) => (
        <li key={`${model.provider}/${model.model}`} className="min-w-0 tabular">
          <span className="text-text-subtle">
            {entry.decision === "learned" ? `${index + 1}. ` : ""}
          </span>
          <span className="font-mono text-xs break-all text-text">
            {model.provider}/{model.model}
          </span>
          <span className="block text-xs text-text-subtle">
            n={model.trials} · {pct(model.passRate)} [{pct(model.ci[0])}, {pct(model.ci[1])}] ·{" "}
            {seconds(model.p50LatencyMs)}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function LearnedRoutingTable({ state }: { state: RoutingState }) {
  if (state.status !== "ok")
    return (
      <Empty
        title={state.status === "absent" ? "No learned routing yet" : "Learned routing unreadable"}
        commands={LEARN_COMMANDS}
      >
        {state.status === "absent" ? (
          <>
            The router uses the order in <Code>config/models.json</Code> until{" "}
            <Code>pnpm route:learn</Code> writes <Code>config/routing.learned.json</Code> from
            result files that record which model served each trial.
          </>
        ) : (
          <>
            <Code>config/routing.learned.json</Code> does not match the learned-routing schema, so
            the router ignores it and uses the order in <Code>config/models.json</Code>.
          </>
        )}
      </Empty>
    );
  const { routing } = state;
  const learned = routing.entries.filter((entry) => entry.decision === "learned").length;
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <p className="text-xs text-text-subtle tabular">
        <span className="font-medium text-text">
          {learned} of {routing.entries.length} mission and role pairs learned
        </span>{" "}
        · {routing.source.trials} graded trials from {routing.source.resultFiles.length} result{" "}
        {routing.source.resultFiles.length === 1 ? "file" : "files"} · at least {routing.minTrials}{" "}
        trials per model ·{" "}
        <time dateTime={routing.generatedAt}>
          {evalDateFormat.format(new Date(routing.generatedAt))}
        </time>
      </p>
      {routing.entries.length === 0 ? (
        <Empty title="No mission has routing evidence" commands={LEARN_COMMANDS}>
          <Code>config/routing.learned.json</Code> lists no mission yet.
        </Empty>
      ) : (
        <>
          <div className="table-wrap hidden @4xl:block">
            <table className={`${rowHeaderTable} min-w-[52rem]`}>
              <caption className="sr-only">Learned model order per mission and role</caption>
              <thead>
                <tr>
                  <th scope="col">Mission and role</th>
                  <th scope="col">Decision</th>
                  <th scope="col">Models: trials, pass rate (95% CI)</th>
                  <th scope="col">Why</th>
                </tr>
              </thead>
              <tbody>
                {routing.entries.map((entry) => (
                  <tr key={`${entry.mission}:${entry.role}`}>
                    <th scope="row">
                      {entry.mission}
                      <span className="block text-xs font-normal text-text-subtle">
                        {entry.role}
                      </span>
                    </th>
                    <td>
                      <Decision entry={entry} />
                    </td>
                    <td className="text-text-muted">
                      <Models entry={entry} />
                    </td>
                    <td className="max-w-md text-text-muted text-pretty">{entry.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="stagger grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:hidden">
            {routing.entries.map((entry) => (
              <li
                key={`${entry.mission}:${entry.role}`}
                className="card flex min-w-0 flex-col gap-3 p-4"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="title-card">{entry.mission}</h3>
                    <p className="text-xs text-text-subtle">{entry.role}</p>
                  </div>
                  <Decision entry={entry} />
                </div>
                <div className="text-sm text-text-muted">
                  <p className="mb-1.5 text-xs text-text-subtle">
                    Models: trials, pass rate (95% CI)
                  </p>
                  <Models entry={entry} />
                </div>
                <p className="mt-auto border-t border-border pt-2.5 text-sm text-text-muted text-pretty">
                  {entry.reason}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
