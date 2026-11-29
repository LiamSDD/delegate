"use client";

import { ChevronRight, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { type Lane, RUN_LANE } from "@/lib/runs/lanes";
import { elapsedMs, formatDuration } from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import { ActivityItemCard } from "./activity-lane";
import { Chip, LiveDot, PanelHeading, PanelPlaceholder, StatusDot } from "./primitives";

function LaneCard({
  lane,
  open,
  onToggle,
  liveFromSeq,
  now,
}: {
  lane: Lane;
  open: boolean;
  onToggle: () => void;
  liveFromSeq: number | null;
  now: number;
}) {
  const running = lane.status === "running";
  const bodyId = `lane-${lane.id}`;
  const fresh = liveFromSeq !== null && (lane.items[0]?.seq ?? 0) > liveFromSeq;
  return (
    <li
      className={cn(
        "@container card overflow-hidden transition-colors",
        running && "border-accent/40 shadow-sm",
        fresh && "motion-safe:animate-card-in",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3 py-2.5 text-left transition-colors hover:bg-surface-2/60"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 text-text-subtle transition-transform",
              open && "rotate-90",
            )}
          />
          <StatusDot
            tone={running ? "accent" : lane.status === "done" ? "success" : "danger"}
            live={running}
          />
          <span className="flex min-w-0 flex-col">
            <span className="title-card truncate">
              {lane.id === RUN_LANE ? "Orchestrator" : (lane.role ?? "agent")}
            </span>
            <span className="truncate font-mono text-2xs text-text-subtle">
              {lane.id === RUN_LANE ? "run" : lane.id}
            </span>
          </span>
        </span>
        <span className="flex basis-full flex-wrap items-center gap-1.5 pl-6 @sm:ml-auto @sm:basis-auto @sm:pl-0">
          {lane.flags > 0 ? (
            <Chip tone="warning">
              <TriangleAlert className="size-3" aria-hidden="true" />
              {lane.flags}
            </Chip>
          ) : null}
          {lane.model === null ? (
            lane.modelRole === null ? null : (
              <Chip>{lane.modelRole}</Chip>
            )
          ) : (
            <Chip className="max-w-48">
              <span className="truncate" title={lane.model}>
                {lane.model}
              </span>
            </Chip>
          )}
          <span className="text-xs text-text-subtle tabular">
            {lane.items.length} · {formatDuration(elapsedMs(lane.startedAt, lane.endedAt, now))}
          </span>
        </span>
      </button>
      {open ? (
        <div id={bodyId} className="animate-fade-in border-t border-border bg-surface-2/30">
          {lane.items.length === 0 ? (
            <p className="flex items-center gap-2 px-3 py-2.5 text-xs text-text-muted">
              {running ? <LiveDot className="text-accent" /> : null}
              {running ? "Spawned. Waiting for its first tool call…" : "No activity recorded."}
            </p>
          ) : (
            <ol role="log" aria-live="off" className="flex flex-col divide-y divide-border">
              {lane.items.map((item) => (
                <ActivityItemCard
                  key={item.key}
                  item={item}
                  fresh={liveFromSeq !== null && item.seq > liveFromSeq}
                />
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function AgentLanes({
  lanes,
  liveFromSeq,
  waiting,
  now,
}: {
  lanes: readonly Lane[];
  liveFromSeq: number | null;
  waiting: boolean;
  now: number;
}) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const running = lanes.filter((lane) => lane.status === "running").length;
  const allClosed = lanes.every((lane) => !(overrides[lane.id] ?? lane.status === "running"));
  return (
    <section aria-labelledby="lanes-heading" className="flex flex-col gap-3">
      <PanelHeading
        id="lanes-heading"
        title="Sub-agents"
        meta={
          <>
            {lanes.length} lane{lanes.length === 1 ? "" : "s"}
            {running > 0 ? ` · ${running} running` : ""}
          </>
        }
        actions={
          lanes.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setOverrides(Object.fromEntries(lanes.map((lane) => [lane.id, allClosed])));
              }}
              className="btn btn-ghost btn-xs"
            >
              {allClosed ? "Expand all" : "Collapse all"}
            </button>
          ) : undefined
        }
      />
      {lanes.length === 0 ? (
        <PanelPlaceholder
          waiting={waiting}
          waitingText="Each sub-agent gets its own lane here once the plan is approved."
          emptyText="This run recorded no agent activity."
        >
          <span className="skeleton h-12 rounded-lg" />
          <span className="skeleton h-12 rounded-lg" />
        </PanelPlaceholder>
      ) : (
        <ol className="stagger flex flex-col gap-2">
          {lanes.map((lane) => (
            <LaneCard
              key={lane.id}
              lane={lane}
              open={overrides[lane.id] ?? lane.status === "running"}
              onToggle={() => {
                setOverrides((current) => ({
                  ...current,
                  [lane.id]: !(current[lane.id] ?? lane.status === "running"),
                }));
              }}
              liveFromSeq={liveFromSeq}
              now={now}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
