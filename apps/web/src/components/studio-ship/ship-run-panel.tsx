"use client";

import { studioPath } from "@delegate/studio";
import Link from "next/link";
import { useMemo, useState } from "react";
import { z } from "zod";

import { EmptyState } from "@/components/ui/page";
import { foldShipRun, type ShipRunView } from "@/lib/studio-ship/run-view";

import type { MissionPanelProps } from "../run/panels/types";
import { decideShip, useOrigin } from "./client";
import { ShipRunCard } from "./ship-run-card";

const InputSchema = z.object({
  target: z.enum(["share", "pull_request"]),
  projectId: z.uuid(),
  versionId: z.uuid(),
});

export function shipViewFromEvents(
  runId: string,
  events: MissionPanelProps["events"],
): ShipRunView | null {
  const created = events[0];
  if (created?.type !== "run.created") return null;
  const input = InputSchema.safeParse(created.payload.input);
  return input.success ? foldShipRun({ runId, ...input.data, events }) : null;
}

export function StudioShipRunPanel({ runId, events }: MissionPanelProps) {
  const folded = useMemo(() => shipViewFromEvents(runId, events), [runId, events]);
  const [decided, setDecided] = useState<ShipRunView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const origin = useOrigin();
  const view = decided !== null && folded?.state === "awaiting_approval" ? decided : folded;
  if (view === null)
    return <EmptyState title="This ship run has no readable input." className="py-8" />;
  return (
    <section
      aria-labelledby="studio-ship-heading"
      className="@container flex min-w-0 flex-col gap-4"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id="studio-ship-heading" className="title-section">
          {view.target === "share" ? "Studio · share link" : "Studio · pull request"}
        </h2>
        <Link
          href={studioPath(view.projectId, view.versionId)}
          className="btn btn-secondary btn-sm"
        >
          Open in the workbench
        </Link>
      </div>
      <ShipRunCard
        view={view}
        busy={busy}
        origin={origin}
        onDecide={(decision) => {
          if (view.request === null) return;
          setBusy(true);
          setError(null);
          void decideShip(view.runId, { decision, specHash: view.request.specHash }).then(
            (result) => {
              setBusy(false);
              if (result.ok) setDecided(result.data);
              else setError(result.message);
            },
          );
        }}
      />
      {error === null ? null : (
        <p
          role="alert"
          className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
        >
          {error}
        </p>
      )}
    </section>
  );
}
