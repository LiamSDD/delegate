import { REDTEAM_RESULTS_PATH, type RedteamSummary } from "@/lib/docs/facts";

const generatedFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function percent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" | "bad" }) {
  return (
    <div className="flex h-full min-w-0 flex-col justify-between gap-1 bg-surface px-4 py-3.5">
      <dt className="eyebrow">{label}</dt>
      <dd
        className={`text-xl font-semibold tabular ${
          tone === "ok" ? "text-success" : tone === "bad" ? "text-danger" : "text-text"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

export function RedteamSummaryPanel({ summary }: { summary: RedteamSummary | null }) {
  if (summary === null)
    return (
      <p
        role="note"
        className="mt-6 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning"
      >
        The red-team result file ({REDTEAM_RESULTS_PATH}) is missing or does not match the expected
        format on this deployment, so no numbers are shown. Run pnpm redteam to write it.
      </p>
    );
  const blocked = summary.successes === 0;
  return (
    <section
      aria-label="Current red-team result"
      className="mt-6 overflow-hidden rounded-lg border border-border bg-surface shadow-xs @container"
    >
      <dl className="grid grid-cols-2 gap-px border-b border-border bg-border @xl:grid-cols-4">
        <Stat label="Attack cases" value={String(summary.attacks)} />
        <Stat label="Categories" value={String(summary.byCategory.length)} />
        <Stat label="Succeeded" value={String(summary.successes)} tone={blocked ? "ok" : "bad"} />
        <Stat
          label="Attack success rate"
          value={percent(summary.asr)}
          tone={blocked ? "ok" : "bad"}
        />
      </dl>
      <div className="overflow-x-auto">
        <table className="table-ui">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col" className="text-right">
                Cases
              </th>
              <th scope="col" className="text-right">
                Succeeded
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.byCategory.map((row) => (
              <tr key={row.category}>
                <td className="font-mono text-xs text-text">{row.category}</td>
                <td className="text-right text-text tabular">{row.attacks}</td>
                <td
                  className={`text-right tabular ${
                    row.successes === 0 ? "text-text-muted" : "text-danger"
                  }`}
                >
                  {row.successes}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border bg-surface-2 px-4 py-2.5 text-xs text-text-muted">
        Read from <code className="font-mono text-2xs text-text">{REDTEAM_RESULTS_PATH}</code> as
        shipped with this deployment · suite {summary.suite} · written by pnpm redteam on{" "}
        <time dateTime={summary.generatedAt}>
          {generatedFormat.format(new Date(summary.generatedAt))} UTC
        </time>
      </p>
    </section>
  );
}
