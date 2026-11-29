"use client";

import { FileWarning } from "lucide-react";
import { useMemo } from "react";

import type { RunEvent } from "@delegate/runtime";

import { buildAgentDeliverables } from "@/lib/runs/build-agent";

import { AssistantCard, EvalResults, GapsList } from "../agents/deliverables";
import { cardTitle, PanelHeading, PanelPlaceholder } from "./primitives";

export function BuildAgentPanel({
  events,
  running,
}: {
  events: readonly RunEvent[];
  running: boolean;
}) {
  const deliverables = useMemo(() => buildAgentDeliverables(events), [events]);
  const { assistant, evals, gaps, invalid } = deliverables;

  return (
    <section aria-labelledby="build-heading" className="flex flex-col gap-6">
      <PanelHeading id="build-heading" title="Assistant" />
      {invalid.length === 0 ? null : (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm"
        >
          <FileWarning className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          <p className="text-text">
            {invalid.join(", ")} did not match the expected schema, so it is not rendered. Nothing
            was guessed.
          </p>
        </div>
      )}
      {assistant === null ? (
        <PanelPlaceholder
          waiting={running}
          waitingText="The site is crawled within its robots.txt, chunked and indexed; the assistant card appears once it is designed."
          emptyText="This run produced no assistant."
        >
          <span className="skeleton h-28 rounded-lg" />
        </PanelPlaceholder>
      ) : (
        <AssistantCard assistant={assistant} passRate={evals?.passRate} />
      )}
      <div className="flex flex-col gap-3">
        <h3 className={cardTitle}>Evals</h3>
        <EvalResults evals={evals} running={running} />
      </div>
      <div className="flex flex-col gap-3">
        <h3 className={cardTitle}>Gaps found</h3>
        <GapsList gaps={gaps} running={running} />
      </div>
    </section>
  );
}
