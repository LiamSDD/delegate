import Link from "next/link";

import type { DocEntry } from "@/lib/docs/registry";

export function AdrIndex({ adrs }: { adrs: readonly DocEntry[] }) {
  if (adrs.length === 0)
    return (
      <p role="note" className="card mt-6 px-4 py-3 text-sm text-text-muted">
        No decision records were found in docs/adr on this deployment.
      </p>
    );
  return (
    <ol
      aria-label={`${adrs.length} architecture decision records`}
      className="card stagger mt-6 divide-y divide-border overflow-hidden"
    >
      {adrs.map((entry) => {
        const meta = [entry.adr?.status, entry.adr?.date].filter(
          (part): part is string => typeof part === "string",
        );
        return (
          <li key={entry.route}>
            <Link
              href={entry.route}
              className="group grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-4 py-3.5 leading-5 transition-colors hover:bg-surface-2/60"
            >
              <span className="font-mono text-xs leading-5 text-text-subtle tabular">
                {entry.adr?.number}
              </span>
              <span className="text-sm font-medium text-text transition-colors group-hover:text-accent">
                {entry.adr?.title ?? entry.label}
              </span>
              {meta.length === 0 ? null : (
                <span className="col-start-2 text-xs text-text-subtle">{meta.join(" · ")}</span>
              )}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
