"use client";

import Link from "next/link";
import { type KeyboardEvent, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { RETENTION_NOTE } from "@/lib/retention";
import { parseBrief } from "@/lib/runs/brief";
import {
  initialReplayState,
  replayClock,
  replayDelayMs,
  replayFrame,
  replayReducer,
} from "@/lib/runs/replay";
import { buildRunView, elapsedMs } from "@/lib/runs/run-view";
import { cn } from "@/lib/utils";

import {
  isForkableMission,
  missionLabel,
  RUNNABLE_MISSION_IDS,
  type RunnableMissionId,
} from "@/lib/m2-contract";
import { PageHeader, PageShell } from "@/components/ui/page";

import { AgentLanes } from "./agent-lanes";
import { AuditPanel } from "./audit-panel";
import { AutopilotBanner } from "./autopilot-panel";
import { BriefPanel } from "./brief-panel";
import { BuildAgentPanel } from "./build-agent-panel";
import { ForkBanner } from "./fork-banner";
import { GoalBriefPanel } from "./goal-panel";
import { ForkButton, ForkPanel } from "./fork-panel";
import { NextActions, nextActionsFor } from "./next-actions";
import { missionPanel } from "./panels/registry";
import { PlanApprovalCard } from "./plan-approval-card";
import { PlanPanel } from "./plan-panel";
import { PlaybookChip } from "./playbook-chip";
import { RepoXrayPanel } from "./repo-xray-panel";
import { useNow } from "./primitives";
import { ReplayBar, ReplayButton } from "./replay-bar";
import { ShipPanel } from "./ship-panel";
import { ToolApprovalCards } from "./tool-approval-card";
import { OutcomeBanner, ResumedBanner, StreamBanner } from "./run-status";
import { METRIC_CARD, METRIC_GRID, RunTopBar } from "./run-top-bar";
import { SummaryStrip } from "./summary-strip";
import { useRunStream } from "./use-run-stream";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

type TabId = "plan" | "activity" | "brief";

export interface RunViewProps {
  runId: string;
  target: string | null;
  detail?: string | null;
  simulated: boolean;
  missionId: string;
  shipEnabled?: boolean;
  buildFromSuggestions?: boolean;
}

function UnknownRun() {
  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Run · 404"
        title="This run is not available"
        description={
          <>It does not exist, belongs to another browser, or was deleted. {RETENTION_NOTE}</>
        }
        actions={
          <>
            <Link href={NEW_RUN_HREF} className="btn btn-primary">
              New run
            </Link>
            <Link href="/runs" className="btn btn-ghost">
              Your runs
            </Link>
          </>
        }
      />
    </PageShell>
  );
}

const SKELETON_METRICS = [0, 1, 2, 3, 4, 5, 6];

function Skeleton({
  target,
  simulated,
  missionId,
}: {
  target: string | null;
  simulated: boolean;
  missionId: string;
}) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-text-muted">{missionLabel(missionId)}</span>
            <span aria-hidden="true" className="skeleton h-5 w-20" />
            {simulated ? <span className="badge badge-warning">Simulated</span> : null}
          </span>
        }
        title={target ?? "run"}
        actions={
          <span aria-hidden="true" className="flex gap-2">
            <span className="skeleton h-8 w-20 rounded-md" />
            <span className="skeleton h-8 w-16 rounded-md" />
          </span>
        }
      />
      <div aria-hidden="true" className="@container">
        <div className={METRIC_GRID}>
          {SKELETON_METRICS.map((index) => (
            <div
              key={index}
              className={cn("card flex flex-col gap-2", METRIC_CARD, index === 2 && "col-span-2")}
            >
              <span className="skeleton h-3.5 w-16" />
              <span className="skeleton h-6 w-20" />
            </div>
          ))}
          <div className={cn("card col-span-full flex flex-col gap-2", METRIC_CARD)}>
            <span className="skeleton h-3.5 w-14" />
            <span className="flex gap-1.5">
              <span className="skeleton h-5.5 w-40" />
              <span className="skeleton h-5.5 w-32" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function planTabLabel(pending: boolean): string {
  return pending ? "Review plan" : "Plan";
}

function isRunnable(id: string): id is RunnableMissionId {
  return (RUNNABLE_MISSION_IDS as readonly string[]).includes(id);
}

function optionalText(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function RunView({
  runId,
  target,
  detail = null,
  simulated,
  missionId,
  shipEnabled = false,
  buildFromSuggestions = false,
}: RunViewProps) {
  const { events: recorded, stream, liveFromSeq, malformed, reconnect } = useRunStream(runId);
  const [replay, dispatchReplay] = useReducer(replayReducer, initialReplayState);
  const [forking, setForking] = useState(false);
  const events = useMemo(() => replayFrame(recorded, replay), [recorded, replay]);
  const view = useMemo(() => (events.length === 0 ? null : buildRunView(events)), [events]);
  const ready = view?.ok === true ? view : null;
  const active = ready !== null && ready.outcome === null;
  const running = ready?.outcome === null || ready === null;
  const liveNow = useNow(active && !replay.active);
  const now = replayClock(recorded, replay) ?? liveNow;
  const lastRecorded = recorded.at(-1);
  const finished = lastRecorded?.type === "run.completed" || lastRecorded?.type === "run.failed";

  useEffect(() => {
    if (!replay.playing) return;
    const previous = recorded[replay.cursor - 1];
    const next = recorded[replay.cursor];
    if (previous === undefined || next === undefined) return;
    const timer = setTimeout(
      () => {
        dispatchReplay({ type: "tick", total: recorded.length });
      },
      replayDelayMs(previous, next, replay.speed),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [recorded, replay]);
  const [chosenTab, setChosenTab] = useState<TabId | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    plan: null,
    activity: null,
    brief: null,
  });

  if (stream.phase === "not_found") return <UnknownRun />;

  const briefParsed =
    ready?.brief?.content === undefined || ready.brief.content === null
      ? null
      : parseBrief(ready.brief.content);
  const isAudit = (ready?.missionId ?? missionId) === "automation-audit";
  const isBuild = (ready?.missionId ?? missionId) === "build-agent";
  const isShip = (ready?.missionId ?? missionId) === "ship-a-pr";
  const isGoal = (ready?.missionId ?? missionId) === "custom-goal";
  const isRepo = (ready?.missionId ?? missionId) === "repo-xray";
  const registered = missionPanel(ready?.missionId ?? missionId);
  const hasBrief =
    isShip ||
    registered?.hasDeliverable(ready?.state ?? null) === true ||
    (ready?.brief !== null && ready?.brief !== undefined) ||
    (ready?.audit !== null && ready?.audit !== undefined) ||
    (ready?.goal !== null && ready?.goal !== undefined) ||
    (isBuild && Object.values(ready?.state.artifacts ?? {}).some((a) => a.kind === "assistant")) ||
    (isRepo && Object.values(ready?.state.artifacts ?? {}).some((a) => a.kind === "repo-xray"));
  const pendingPlan = replay.active ? null : (ready?.pendingPlan ?? null);
  const tab: TabId = chosenTab ?? (pendingPlan !== null ? "plan" : hasBrief ? "brief" : "activity");
  const TABS: { id: TabId; label: string }[] = [
    { id: "plan", label: planTabLabel(pendingPlan !== null) },
    { id: "activity", label: "Agents" },
    {
      id: "brief",
      label:
        registered !== undefined
          ? registered.tabLabel(ready?.state ?? null)
          : isShip
            ? ready?.state.ship?.approval?.status === "pending"
              ? "Review & ship"
              : "Ship"
            : isAudit
              ? "Audit"
              : isBuild
                ? "Assistant"
                : isRepo
                  ? "X-ray"
                  : isGoal
                    ? "Goal brief"
                    : "Brief",
    },
  ];
  const actions =
    ready === null
      ? []
      : nextActionsFor(
          ready.missionId,
          ready.url,
          ready.outcome?.kind === "completed",
          ready.nextActions,
        );

  const stop = () => {
    setStopping(true);
    setStopError(null);
    void fetch(`/api/runs/${runId}/cancel`, { method: "POST" }).then(
      (response) => {
        setStopping(false);
        if (!response.ok && response.status !== 409) setStopError("Could not stop the run.");
      },
      () => {
        setStopping(false);
        setStopError("Could not reach the server to stop the run.");
      },
    );
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = TABS[(index + delta + TABS.length) % TABS.length];
    if (next === undefined) return;
    setChosenTab(next.id);
    tabRefs.current[next.id]?.focus();
  };

  const goalText = (() => {
    const created = events[0];
    return created?.type === "run.created"
      ? optionalText(created.payload.input, "goal")
      : undefined;
  })();
  const input =
    ready !== null && ready.missionId === "custom-goal" && goalText !== undefined
      ? {
          missionId: "custom-goal" as const,
          input: { goal: goalText, ...(ready.url === null ? {} : { url: ready.url }) },
        }
      : ready?.url === null || ready?.url === undefined || !isRunnable(ready.missionId)
        ? null
        : (() => {
            const created = events[0];
            const raw = created?.type === "run.created" ? created.payload.input : {};
            const fields = ["focus", "department", "goal", "name", "opportunityId", "ref"] as const;
            const extra = Object.fromEntries(
              fields.flatMap((key) => {
                const value = optionalText(raw, key);
                return value === undefined ? [] : [[key, value]];
              }),
            );
            const parentRunId = optionalText(raw, "parentRunId");
            return {
              missionId: ready.missionId,
              input: { url: ready.url, ...extra },
              ...(parentRunId === undefined ? {} : { parentRunId }),
            };
          })();

  return (
    <PageShell>
      {ready === null ? (
        <Skeleton target={target} simulated={simulated} missionId={missionId} />
      ) : (
        <RunTopBar
          runId={runId}
          title={target}
          detail={detail}
          view={ready}
          now={now}
          onStop={stop}
          stopping={stopping}
          stopError={stopError}
          replaying={replay.active}
          actions={
            finished && !replay.active ? (
              <>
                <ReplayButton
                  onStart={() => {
                    setForking(false);
                    dispatchReplay({ type: "start", total: recorded.length });
                  }}
                />
                {isForkableMission(ready.missionId) ? (
                  <ForkButton
                    onOpen={() => {
                      setForking((open) => !open);
                    }}
                  />
                ) : null}
              </>
            ) : null
          }
        />
      )}

      <div className="flex min-w-0 flex-col">
        <div
          aria-live="polite"
          data-print="hide"
          className="flex flex-col gap-3 [&:not(:empty)]:mb-6"
        >
          {replay.active ? (
            <ReplayBar events={recorded} state={replay} dispatch={dispatchReplay} />
          ) : (
            <StreamBanner stream={stream} onReconnect={reconnect} />
          )}
          {forking &&
          finished &&
          !replay.active &&
          isForkableMission(ready?.missionId ?? missionId) ? (
            <ForkPanel
              runId={runId}
              events={recorded}
              onClose={() => {
                setForking(false);
              }}
            />
          ) : null}
          <AutopilotBanner events={recorded} />
          <ForkBanner runId={runId} events={recorded} />
          <ResumedBanner events={events} />
          {ready?.outcome === null || ready?.outcome === undefined ? null : (
            <OutcomeBanner
              outcome={ready.outcome}
              durationMs={elapsedMs(ready.createdAt, ready.finishedAt, now)}
              brief={briefParsed?.ok === true ? briefParsed.brief : null}
              input={input}
            />
          )}
          {ready === null ? null : <SummaryStrip view={ready} events={events} />}
          {ready?.state.playbook === undefined ? null : (
            <PlaybookChip applied={ready.state.playbook} />
          )}
        </div>
        {view?.ok === false ? (
          <div
            role="alert"
            className="mb-6 flex flex-col gap-1 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm"
          >
            <p className="font-medium text-danger">The event log could not be rebuilt</p>
            <p className="break-words text-text-muted">{view.error}</p>
          </div>
        ) : null}
        {malformed > 0 ? (
          <p className="mb-6 text-xs text-warning">
            {malformed} event{malformed === 1 ? "" : "s"} failed validation and were skipped.
          </p>
        ) : null}

        <div className="@container">
          <div
            data-print="hide"
            className="sticky top-(--shell-top) z-10 -mx-1 mb-5 bg-bg px-1 py-2 @2xl:hidden"
          >
            <div role="tablist" aria-label="Run panels" data-print="hide" className="tablist">
              {TABS.map((item, index) => (
                <button
                  key={item.id}
                  ref={(node) => {
                    tabRefs.current[item.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${item.id}`}
                  aria-selected={tab === item.id}
                  aria-controls={`panel-${item.id}`}
                  tabIndex={tab === item.id ? 0 : -1}
                  onClick={() => {
                    setChosenTab(item.id);
                  }}
                  onKeyDown={(event) => {
                    onTabKey(event, index);
                  }}
                  className="tab flex-1 justify-center"
                >
                  {item.label}
                  {item.id === "brief" && hasBrief && tab !== "brief" ? (
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                  ) : null}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 @2xl:grid-cols-2 @2xl:gap-x-6 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @5xl:grid-rows-[auto_1fr] @5xl:gap-x-8">
            {pendingPlan === null ? null : (
              <div
                data-print="hide"
                className={cn(tab === "plan" ? "block" : "hidden", "@2xl:col-span-2 @2xl:block")}
              >
                <PlanApprovalCard
                  key={pendingPlan.version}
                  runId={runId}
                  version={pendingPlan.version}
                  steps={pendingPlan.steps}
                  missionId={ready?.missionId ?? missionId}
                  buildFromSuggestions={buildFromSuggestions}
                />
              </div>
            )}
            <div
              id="panel-plan"
              role="tabpanel"
              aria-labelledby="tab-plan"
              data-print="hide"
              className={cn(
                "min-w-0 animate-fade-in",
                pendingPlan === null && tab === "plan" ? "block" : "hidden",
                pendingPlan === null && "@2xl:block",
              )}
            >
              <PlanPanel
                versions={ready?.planVersions ?? []}
                steps={ready?.steps ?? []}
                now={now}
                waiting={running}
                approval={ready?.planApproval ?? null}
              />
            </div>
            <div
              id="panel-activity"
              role="tabpanel"
              aria-labelledby="tab-activity"
              data-print="hide"
              className={cn(
                "min-w-0 animate-fade-in",
                tab === "activity" ? "block" : "hidden",
                pendingPlan === null && "@2xl:block",
              )}
            >
              <AgentLanes
                lanes={ready?.lanes ?? []}
                liveFromSeq={replay.active ? 0 : liveFromSeq}
                waiting={running}
                now={now}
              />
            </div>
            <div
              id="panel-brief"
              role="tabpanel"
              aria-labelledby="tab-brief"
              data-print="full"
              className={cn(
                tab === "brief" ? "block" : "hidden",
                "min-w-0 animate-fade-in flex-col gap-6 @2xl:col-span-2 @2xl:flex",
                pendingPlan === null &&
                  "@5xl:col-span-1 @5xl:col-start-2 @5xl:row-span-2 @5xl:row-start-1",
                tab === "brief" && "flex",
              )}
            >
              <ToolApprovalCards runId={runId} events={events} running={running} />
              <NextActions runId={runId} actions={actions} />
              {registered !== undefined ? (
                <registered.Panel
                  runId={runId}
                  events={events}
                  state={ready?.state ?? null}
                  running={running}
                />
              ) : isShip ? (
                <ShipPanel runId={runId} events={events} running={running} />
              ) : isGoal ? (
                <GoalBriefPanel artifact={ready?.goal ?? null} running={running} />
              ) : isRepo ? (
                <RepoXrayPanel
                  runId={runId}
                  events={events}
                  running={running}
                  shipEnabled={shipEnabled && ready?.execution !== "simulated"}
                />
              ) : isBuild ? (
                <BuildAgentPanel events={events} running={running} />
              ) : isAudit ? (
                <AuditPanel
                  runId={runId}
                  buildActions={actions}
                  buildFromSuggestions={buildFromSuggestions}
                  artifact={ready?.audit ?? null}
                  target={ready?.target ?? target}
                  running={running}
                  unverified={
                    ready !== null && ready.outcome !== null && ready.outcome.kind !== "completed"
                  }
                />
              ) : (
                <BriefPanel
                  artifact={ready?.brief ?? null}
                  target={ready?.target ?? target}
                  running={running}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      <p data-print="hide" className="border-t border-border pt-4 text-xs text-text-subtle">
        {RETENTION_NOTE} Everything on this page is rebuilt from the run’s event log
        {ready?.execution === "simulated"
          ? "; this run used the simulated dev runner, so nothing was researched and no model was called."
          : "."}
      </p>
    </PageShell>
  );
}
