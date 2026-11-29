"use client";

import { BuildBatchInputSchema, foldBuildBatch, type BuildBatchItem } from "@delegate/runtime";
import Link from "next/link";
import { useMemo } from "react";

import { EmptyState } from "@/components/ui/page";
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
    return <EmptyState title={BUILD_BATCH_PANEL_COPY.unreadable} className="px-4 py-8" />;
  const folded = new Map(view.items.map((item) => [item.key, item]));
  return (
    <section aria-labelledby={`${runId}-queue`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={`${runId}-queue`} className={panelTitle}>
            {BUILD_BATCH_PANEL_COPY.heading}
          </h2>
          <p className="max-w-prose text-sm text-text-muted">{BUILD_BATCH_PANEL_COPY.intro}</p>
        </div>
        <Link href={`/runs/${view.input.sourceRunId}`} className="btn btn-ghost btn-sm">
          {BUILD_BATCH_PANEL_COPY.source}
        </Link>
      </div>
      <ol className="@container card stagger flex flex-col divide-y divide-border">
        {view.input.items.map((entry, index) => {
          const item = folded.get(entry.key);
          const label = itemLabel(entry.source);
          return (
            <li
              key={entry.key}
              data-build-row={entry.key}
              className="flex flex-col gap-2 px-4 py-3 @xl:flex-row @xl:items-center @xl:gap-3"
            >
              <span className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border-strong text-2xs font-medium text-text-muted tabular">
                  {String(item?.position ?? index + 1).padStart(2, "0")}
                </span>
                <span className="title-card min-w-0 break-words">{label}</span>
              </span>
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
