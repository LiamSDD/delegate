"use client";

import { BuildBatchInputSchema, foldBuildBatch, type BuildBatchItem } from "@delegate/runtime";
import Link from "next/link";
import { useMemo } from "react";

import { rowBuildFromBatchItem } from "@/lib/runs/build-review";

import { BuildCell } from "./opportunity-review-card";
import type { MissionPanelProps } from "./panels/types";
import { panelTitle } from "./primitives";

export const BUILD_BATCH_PANEL_COPY = {
  heading: "Build queue",
  intro:
    "One code build per suggestion. At most two build at a time; the rest wait for a slot in order.",
  unreadable: "This build queue has no readable input.",
  source: "Back to the suggestions",
} as const;

function itemLabel(source: BuildBatchItem["source"]): string {
  return source.kind === "opportunity"
    ? `Suggestion ${source.opportunityId}`
    : `Plan step ${source.stepId}`;
}

export function BuildBatchPanel({ runId, events }: MissionPanelProps) {
  const view = useMemo(() => {
    const created = events[0];
    if (created?.type !== "run.created") return null;
    const input = BuildBatchInputSchema.safeParse(created.payload.input);
    if (!input.success) return null;
    try {
      return { input: input.data, items: foldBuildBatch(events).items };
    } catch {
      return null;
    }
  }, [events]);
  if (view === null)
    return <p className="card p-4 text-sm text-text-muted">{BUILD_BATCH_PANEL_COPY.unreadable}</p>;
  const folded = new Map(view.items.map((item) => [item.key, item]));
  return (
    <section aria-labelledby={`${runId}-queue`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={`${runId}-queue`} className={panelTitle}>
            {BUILD_BATCH_PANEL_COPY.heading}
          </h2>
          <p className="text-sm text-text-muted">{BUILD_BATCH_PANEL_COPY.intro}</p>
        </div>
        <Link href={`/runs/${view.input.sourceRunId}`} className="btn btn-ghost btn-sm">
          {BUILD_BATCH_PANEL_COPY.source}
        </Link>
      </div>
      <ol className="card flex flex-col divide-y divide-border">
        {view.input.items.map((entry, index) => {
          const item = folded.get(entry.key);
          const label = itemLabel(entry.source);
          return (
            <li
              key={entry.key}
              data-build-row={entry.key}
              className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center"
            >
              <span className="w-5 text-xs text-text-subtle tabular">
                {String(item?.position ?? index + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0 flex-1 text-sm text-text">{label}</span>
              <BuildCell
                build={
                  item === undefined
                    ? { state: "queued", position: index + 1 }
                    : rowBuildFromBatchItem(item)
                }
                label={label}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
