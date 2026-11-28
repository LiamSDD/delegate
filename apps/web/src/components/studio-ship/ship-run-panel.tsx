"use client";

import { studioPath } from "@delegate/studio";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { z } from "zod";

import { foldShipRun, type ShipRunView } from "@/lib/studio-ship/run-view";

import type { MissionPanelProps } from "../run/panels/types";
import { actionButton, Eyebrow } from "../run/primitives";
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
    return <p className="text-sm text-text-muted">This ship run has no readable input.</p>;
  return (
    <section aria-labelledby="studio-ship-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="studio-ship-heading">
          <Eyebrow>
            {view.target === "share" ? "Studio · share link" : "Studio · pull request"}
          </Eyebrow>
        </h2>
        <Link
          href={studioPath(view.projectId, view.versionId)}
          className={`${actionButton} ml-auto`}
        >
          Open in the workbench
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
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
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
