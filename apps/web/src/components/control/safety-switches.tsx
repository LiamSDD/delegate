"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { cn } from "@/lib/utils";

import { plural, utcDateTime } from "./format";
import { postJson, readError } from "./http";

export interface SwitchEvent {
  id: number;
  action: "workspace.runs_paused" | "workspace.runs_resumed" | "workspace.runs_stopped";
  at: string;
  runs: number | null;
}

const ACTIVITY_LABEL: Record<SwitchEvent["action"], string> = {
  "workspace.runs_paused": "New runs paused",
  "workspace.runs_resumed": "New runs resumed",
  "workspace.runs_stopped": "All active runs stopped",
};

function ErrorLine({ message }: { message: string | null }) {
  return message === null ? null : (
    <p
      role="alert"
      className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
    >
      {message}
    </p>
  );
}

function PauseSwitch({
  pausedAt,
  hasWorkspace,
}: {
  pausedAt: string | null;
  hasWorkspace: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paused = pausedAt !== null;

  const flip = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await postJson("/control/pause", { paused: !paused });
      if (response.ok) router.refresh();
      else setError(await readError(response));
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setBusy(false);
  };

  return (
    <div data-switch="pause" className="@container min-w-0 p-4">
      <div className="flex min-w-0 flex-col gap-3 @md:flex-row @md:items-start @md:justify-between @md:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="title-card">Pause new runs</h3>
            <span className={paused ? "badge badge-warning" : "badge badge-success"}>
              {paused ? "Paused" : "Accepting runs"}
            </span>
          </div>
          <p className="max-w-2xl text-sm text-text-muted text-pretty">
            {paused ? (
              <>
                Paused since{" "}
                <time dateTime={pausedAt} className="text-text tabular">
                  {utcDateTime.format(new Date(pausedAt))} UTC
                </time>
                . Every way of starting a run in this workspace is refused with a clear error: the
                web app, the API, MCP clients and the next step of an Autopilot run. Runs that were
                already going keep going.
              </>
            ) : (
              <>
                While paused, every way of starting a run in this workspace is refused with a clear
                error: the web app, the API, MCP clients and the next step of an Autopilot run. The
                database enforces it. Runs that are already going keep going.
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2">
          <button
            type="button"
            disabled={busy || !hasWorkspace}
            aria-pressed={paused}
            onClick={() => {
              void flip();
            }}
            className="btn btn-secondary btn-sm"
          >
            <span
              aria-hidden="true"
              className={cn(
                "relative inline-flex h-3.5 w-6 shrink-0 rounded-full transition-colors",
                paused ? "bg-warning" : "bg-border-strong",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 size-2.5 rounded-full bg-surface shadow-xs transition-transform",
                  paused ? "translate-x-3" : "translate-x-0.5",
                )}
              />
            </span>
            {busy ? "Saving…" : paused ? "Resume new runs" : "Pause new runs"}
          </button>
          {hasWorkspace ? null : (
            <span className="max-w-56 text-xs text-text-subtle">
              Available once this browser has a workspace: start a run first.
            </span>
          )}
        </div>
      </div>
      {error === null ? null : (
        <div className="mt-3">
          <ErrorLine message={error} />
        </div>
      )}
    </div>
  );
}

function StopAll({ activeRuns }: { activeRuns: number }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState<number | null>(null);

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await postJson("/control/stop-all", { confirm: "stop all runs" });
      if (response.ok) {
        const body = (await response.json().catch(() => null)) as { stopped?: unknown } | null;
        setStopped(typeof body?.stopped === "number" ? body.stopped : activeRuns);
        setConfirming(false);
        router.refresh();
      } else setError(await readError(response));
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setBusy(false);
  };

  return (
    <div data-switch="stop-all" className="@container flex min-w-0 flex-col gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-3 @md:flex-row @md:items-start @md:justify-between @md:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="title-card">Stop all active runs</h3>
            <span className="badge">{plural(activeRuns, "active run")}</span>
          </div>
          <p className="max-w-2xl text-sm text-text-muted text-pretty">
            Cancels every run that has not finished, the same way the Stop button on a run does. It
            cannot be undone: a stopped run keeps its log and the work it finished, and has to be
            started again by hand. It does not pause new runs.
          </p>
        </div>
        {confirming ? null : (
          <div className="flex shrink-0 flex-col items-start gap-2">
            <button
              type="button"
              disabled={activeRuns === 0}
              onClick={() => {
                setStopped(null);
                setError(null);
                setConfirming(true);
              }}
              className="btn btn-danger-ghost btn-sm border-danger/30"
            >
              Stop all active runs…
            </button>
            {activeRuns === 0 ? (
              <span className="max-w-56 text-xs text-text-subtle">
                Nothing is running, so nothing to stop.
              </span>
            ) : null}
          </div>
        )}
      </div>
      {confirming ? (
        <div
          role="group"
          aria-label="Confirm stopping all active runs"
          className="flex animate-fade-in flex-col gap-3 rounded-lg border border-danger/30 bg-danger-soft p-3"
        >
          <p className="text-sm text-text">
            Stop {plural(activeRuns, "active run")} now? Approvals waiting on them are dropped.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void stop();
              }}
              className="btn btn-danger btn-sm"
            >
              {busy ? "Stopping…" : `Yes, stop ${plural(activeRuns, "run")}`}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
              }}
              className="btn btn-secondary btn-sm"
            >
              Keep them running
            </button>
          </div>
        </div>
      ) : null}
      {stopped === null ? null : (
        <p role="status" className="animate-fade-in text-sm text-text-muted">
          Stopped {plural(stopped, "run")}. It is recorded in the workspace audit trail and listed
          below.
        </p>
      )}
      <ErrorLine message={error} />
    </div>
  );
}

export function SafetySwitches({
  pausedAt,
  activeRuns,
  hasWorkspace,
  activity,
}: {
  pausedAt: string | null;
  activeRuns: number;
  hasWorkspace: boolean;
  activity: SwitchEvent[];
}) {
  return (
    <div className="card flex min-w-0 flex-col divide-y divide-border">
      <PauseSwitch pausedAt={pausedAt} hasWorkspace={hasWorkspace} />
      <StopAll activeRuns={activeRuns} />
      <div className="rounded-b-lg bg-surface-2/50 px-4 py-3">
        {activity.length === 0 ? (
          <p className="text-xs text-text-subtle">
            Neither switch has been used in this workspace. Each use is written to the workspace
            audit trail before it takes effect and listed here.
          </p>
        ) : (
          <ol aria-label="Recent switch activity" className="flex flex-col gap-1.5">
            {activity.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-text-subtle"
              >
                <time dateTime={entry.at} className="tabular">
                  {utcDateTime.format(new Date(entry.at))} UTC
                </time>
                <span className="text-text-muted">
                  {ACTIVITY_LABEL[entry.action]}
                  {entry.runs === null ? "" : ` (${plural(entry.runs, "run")})`}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
