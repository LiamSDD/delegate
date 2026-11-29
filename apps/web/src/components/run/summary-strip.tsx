"use client";

import type { RunEvent } from "@delegate/runtime";

import type { RunView } from "@/lib/runs/run-view";
import { sourceCount, summaryItems } from "@/lib/runs/summary";

type ReadyView = Extract<RunView, { ok: true }>;

export function SummaryStrip({ view, events }: { view: ReadyView; events: readonly RunEvent[] }) {
  if (view.outcome?.kind !== "completed" || view.finishedAt === null) return null;
  const items = summaryItems({
    createdAt: view.createdAt,
    finishedAt: view.finishedAt,
    agents: view.lanes.length,
    sources: sourceCount(view, events),
    citation: view.citation,
    costMicroUsd: view.usage.costMicroUsd,
    providers: view.providers,
    models: view.modelMix.map((entry) => entry.model),
  });
  return (
    <section aria-label="What Delegate did" className="@container card-muted animate-fade-in">
      <div className="flex flex-col gap-2 px-4 py-3 @2xl:flex-row @2xl:items-center @2xl:gap-6">
        <p className="title-card shrink-0">What Delegate did</p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2">
          {items.map((item) => (
            <div key={item.label} className="flex min-w-0 items-baseline gap-1.5">
              <dt className="text-xs text-text-subtle">{item.label}</dt>
              <dd className="truncate text-sm font-medium text-text tabular">
                {item.value}
                {item.hint === undefined ? null : (
                  <span className="ml-1 text-xs font-normal text-text-subtle">{item.hint}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
