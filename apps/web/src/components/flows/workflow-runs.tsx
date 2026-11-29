"use client";

import { ChevronDown, RefreshCw, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { noticeClass, quietButton, toneClass } from "@/components/studio/agents/builder/fields";
import { EmptyState } from "@/components/ui/page";
import { type FlowGraph, TRIGGER_LABELS } from "@/lib/flows/graph";

import {
  cancelWorkflowRun,
  listWorkflowRunPage,
  readWorkflowRun,
  rerunWorkflowRun,
  type WorkflowEventView,
  type WorkflowRunFilter,
  type WorkflowRunPage,
  type WorkflowRunView,
} from "./client";

const POLL_MS = 3_000;

const FILTERS: readonly { value: WorkflowRunFilter | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "active", label: "Active" },
  { value: "succeeded", label: "Succeeded" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
];
const ACTIVE = new Set<WorkflowRunView["status"]>(["queued", "running", "waiting"]);

const RUN_TONE: Record<WorkflowRunView["status"], string> = {
  queued: "",
  running: "",
  waiting: "badge-warning",
  succeeded: "badge-success",
  failed: "badge-danger",
  cancelled: "",
};

const RUN_LABEL: Record<WorkflowRunView["status"], string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

function RunBadge({ status }: { status: WorkflowRunView["status"] }) {
  return (
    <span className={`badge ${RUN_TONE[status]}`}>
      {status === "running" || status === "queued" ? (
        <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden />
      ) : null}
      {RUN_LABEL[status]}
    </span>
  );
}

function triggerName(kind: string): string {
  const labels: Readonly<Record<string, string>> = TRIGGER_LABELS;
  return Object.hasOwn(labels, kind) ? (labels[kind] ?? kind) : `from ${kind}`;
}

interface StepAttempt {
  nodeId: string;
  attempt: number;
  input: unknown;
  output: unknown;
  error: string | null;
  status: "running" | "succeeded" | "failed" | "retrying" | "waiting" | "stopped";
  durationMs: number | null;
  port: string | null;
  at: string;
  notes: string[];
}

function attemptsOf(events: readonly WorkflowEventView[]): {
  steps: StepAttempt[];
  notes: string[];
} {
  const steps: StepAttempt[] = [];
  const notes: string[] = [];
  const current = (nodeId: string | null) =>
    nodeId === null ? undefined : [...steps].reverse().find((step) => step.nodeId === nodeId);
  for (const event of events) {
    const payload = event.payload;
    if (event.type === "step.started" && event.nodeId !== null) {
      steps.push({
        nodeId: event.nodeId,
        attempt: typeof payload.attempt === "number" ? payload.attempt : 1,
        input: payload.input ?? null,
        output: null,
        error: null,
        status: "running",
        durationMs: null,
        port: null,
        at: event.at,
        notes: [],
      });
      continue;
    }
    const step = current(event.nodeId);
    if (event.type === "step.succeeded" && step !== undefined) {
      step.status = "succeeded";
      step.output = payload.output ?? null;
      step.durationMs = typeof payload.durationMs === "number" ? payload.durationMs : null;
      step.port = typeof payload.port === "string" ? payload.port : null;
    } else if (event.type === "step.failed" && step !== undefined) {
      step.status = typeof payload.retryAt === "string" ? "retrying" : "failed";
      step.error = typeof payload.error === "string" ? payload.error : "The step failed.";
      step.durationMs = typeof payload.durationMs === "number" ? payload.durationMs : null;
    } else if (event.type === "step.waiting" && step !== undefined) {
      step.status = "waiting";
      step.notes.push(`Waiting until ${new Date(String(payload.until)).toLocaleString()}`);
    } else if (event.type === "step.dispatched" && step !== undefined) {
      if (typeof payload.runId === "string") step.notes.push(`Agent run ${payload.runId}`);
    } else if (event.type === "step.item" && step !== undefined) {
      step.notes.push(`Item ${String(payload.index)} done`);
    } else if (event.type === "run.cancelled") {
      for (const step of steps)
        if (step.status === "running" || step.status === "waiting") step.status = "stopped";
    } else if (event.type === "run.yielded") {
      notes.push(
        payload.reason === "time_budget"
          ? "Paused at the time budget and continued in a new worker."
          : payload.reason === "waiting"
            ? `Parked until ${new Date(String(payload.until)).toLocaleString()}.`
            : "Waiting for a step to finish elsewhere.",
      );
    }
  }
  return { steps, notes };
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-text-subtle">—</span>;
  return (
    <pre className="code-block max-h-48 overflow-auto whitespace-pre-wrap break-words">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

function RunActions({
  workflowId,
  run,
  onChanged,
}: {
  workflowId: string;
  run: WorkflowRunView;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<"cancel" | "rerun" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const act = (kind: "cancel" | "rerun") => {
    setBusy(kind);
    setMessage(null);
    const work =
      kind === "cancel"
        ? cancelWorkflowRun(workflowId, run.id).then(() => "The run was cancelled.")
        : rerunWorkflowRun(workflowId, run.id).then(
            () => "Started a new run with the same trigger input.",
          );
    work
      .then((text) => {
        setMessage({ tone: "ok", text });
        onChanged();
      })
      .catch((error: unknown) => {
        setMessage({
          tone: "error",
          text: error instanceof Error ? error.message : "That did not work. Try again.",
        });
      })
      .finally(() => {
        setBusy(null);
      });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {ACTIVE.has(run.status) ? (
        <button
          type="button"
          className="btn btn-danger-ghost btn-xs"
          disabled={busy !== null}
          onClick={() => {
            act("cancel");
          }}
        >
          <Square aria-hidden="true" className="size-3 fill-current" />
          {busy === "cancel" ? "Cancelling…" : "Cancel run"}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={busy !== null}
          onClick={() => {
            act("rerun");
          }}
        >
          <RotateCcw aria-hidden="true" />
          {busy === "rerun" ? "Starting…" : "Run again with this input"}
        </button>
      )}
      {message === null ? null : (
        <span
          role={message.tone === "error" ? "alert" : "status"}
          className={`text-xs ${message.tone === "error" ? "text-danger" : "text-text-muted"}`}
        >
          {message.text}
        </span>
      )}
    </div>
  );
}

function RunDetail({
  workflowId,
  run,
  graph,
  onChanged,
}: {
  workflowId: string;
  run: WorkflowRunView;
  graph: FlowGraph;
  onChanged: () => void;
}) {
  const [events, setEvents] = useState<WorkflowEventView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => {
    readWorkflowRun(workflowId, run.id)
      .then((detail) => {
        setEvents(detail.events);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "The run log could not be loaded.");
      });
  }, [workflowId, run.id]);
  useEffect(() => {
    load();
  }, [load, run.status]);
  if (problem !== null) return <p className={`${noticeClass} ${toneClass.error}`}>{problem}</p>;
  if (events === null)
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        <span className="sr-only">Loading the run log…</span>
        <span aria-hidden="true" className="skeleton h-4 w-48" />
        <span aria-hidden="true" className="skeleton h-20 w-full" />
      </div>
    );
  const { steps, notes } = attemptsOf(events);
  const labels = new Map(graph.nodes.map((node) => [node.id, node.label]));
  return (
    <div className="flex flex-col gap-3">
      <RunActions workflowId={workflowId} run={run} onChanged={onChanged} />
      {run.error === null ? null : run.status === "cancelled" ? (
        <p className={`${noticeClass} border-border bg-surface-2 text-text-muted`}>{run.error}</p>
      ) : (
        <p className={`${noticeClass} ${toneClass.error}`}>{run.error}</p>
      )}
      {notes.map((note, index) => (
        <p key={index} className="text-xs text-text-subtle">
          {note}
        </p>
      ))}
      {steps.length === 0 ? (
        <p className="text-sm text-text-subtle">No steps have run yet.</p>
      ) : null}
      <ol className="stagger flex flex-col gap-3">
        {steps.map((step, index) => (
          <li
            key={`${step.nodeId}-${String(index)}`}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
              <span className="title-card">{labels.get(step.nodeId) ?? step.nodeId}</span>
              <code className="text-2xs text-text-subtle">{step.nodeId}</code>
              <span className="tabular">attempt {String(step.attempt)}</span>
              <span
                className={`badge ${
                  step.status === "succeeded"
                    ? "badge-success"
                    : step.status === "failed"
                      ? "badge-danger"
                      : step.status === "retrying"
                        ? "badge-warning"
                        : ""
                }`}
              >
                {step.status === "retrying" ? "failed, retrying" : step.status}
              </span>
              {step.port === null || step.port === "next" ? null : <span>took “{step.port}”</span>}
              {step.durationMs === null ? null : (
                <span className="tabular">{String(step.durationMs)} ms</span>
              )}
            </div>
            {step.error === null ? null : (
              <p className="text-sm break-words text-danger">{step.error}</p>
            )}
            {step.notes.map((note, at) => (
              <p key={at} className="text-xs text-text-subtle">
                {note}
              </p>
            ))}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @3xl:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="eyebrow">Input</span>
                <Json value={step.input} />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="eyebrow">Output</span>
                <Json value={step.output} />
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function WorkflowRuns({
  workflowId,
  graph,
  refreshKey,
}: {
  workflowId: string;
  graph: FlowGraph;
  refreshKey: number;
}) {
  const [first, setFirst] = useState<WorkflowRunPage | null>(null);
  const [older, setOlder] = useState<WorkflowRunPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<WorkflowRunFilter | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const refresh = useCallback(() => {
    listWorkflowRunPage(workflowId, { status: filter ?? undefined })
      .then((page) => {
        setFirst(page);
        setProblem(null);
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "Runs could not be loaded.");
      });
  }, [workflowId, filter]);
  const shownIds = new Set(first?.runs.map((run) => run.id) ?? []);
  const runs =
    first === null
      ? null
      : [...first.runs, ...(older?.runs ?? []).filter((run) => !shownIds.has(run.id))];
  const nextCursor = older === null ? (first?.nextCursor ?? null) : older.nextCursor;
  const loadMore = () => {
    if (nextCursor === null) return;
    setLoadingMore(true);
    listWorkflowRunPage(workflowId, { status: filter ?? undefined, before: nextCursor })
      .then((page) => {
        setOlder((current) => ({
          runs: [...(current?.runs ?? []), ...page.runs],
          nextCursor: page.nextCursor,
        }));
      })
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : "Older runs could not be loaded.");
      })
      .finally(() => {
        setLoadingMore(false);
      });
  };
  useEffect(() => {
    refresh();
  }, [refresh, refreshKey]);
  const active = runs?.some((run) => ACTIVE.has(run.status)) === true;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, refresh]);
  return (
    <section aria-labelledby="runs-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="runs-title" className="title-section">
            Run log
          </h2>
          <p className="text-xs text-text-subtle tabular">
            {runs === null || runs.length === 0
              ? "Every run of the saved workflow, newest first."
              : `${runs.length === 1 ? "1 run" : `${String(runs.length)} runs`}${active ? " · refreshing while a run is active" : ""}`}
          </p>
        </div>
        <button type="button" className={quietButton} onClick={refresh}>
          <RefreshCw aria-hidden="true" />
          Refresh
        </button>
      </div>
      <fieldset className="min-w-0 max-w-full">
        <legend className="sr-only">Show runs</legend>
        <div className="segmented max-w-full flex-wrap">
          {FILTERS.map((option) => {
            const selected = filter === option.value;
            return (
              <label
                key={option.label}
                data-state={selected ? "active" : undefined}
                className="tab relative cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
              >
                <input
                  type="radio"
                  name={`runs-filter-${workflowId}`}
                  checked={selected}
                  onChange={() => {
                    setFilter(option.value);
                    setFirst(null);
                    setOlder(null);
                    setOpen(null);
                  }}
                  className="sr-only"
                />
                {option.label}
              </label>
            );
          })}
        </div>
      </fieldset>
      {problem === null ? null : <p className={`${noticeClass} ${toneClass.error}`}>{problem}</p>}
      {runs === null && problem === null ? (
        <div aria-busy="true" className="card flex flex-col divide-y divide-border">
          <span className="sr-only">Loading runs…</span>
          {[0, 1].map((row) => (
            <span key={row} aria-hidden="true" className="flex items-center gap-3 px-4 py-3.5">
              <span className="skeleton h-5 w-20" />
              <span className="skeleton h-3.5 w-40 max-w-full" />
            </span>
          ))}
        </div>
      ) : null}
      {runs?.length === 0 ? (
        filter === null ? (
          <EmptyState
            title="No runs yet"
            description="Press Run, or wait for the trigger. Each step's input, output, duration and error show here."
          />
        ) : (
          <EmptyState
            title="No runs match"
            description="No run of this workflow has that status. Pick another filter."
          />
        )
      ) : null}
      {runs === null || runs.length === 0 ? null : (
        <ul className="card stagger flex min-w-0 flex-col divide-y divide-border overflow-hidden">
          {runs.map((run) => (
            <li key={run.id} className="flex min-w-0 flex-col">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-xs text-text-muted transition-colors -outline-offset-2 hover:bg-surface-2"
                aria-expanded={open === run.id}
                onClick={() => {
                  setOpen(open === run.id ? null : run.id);
                }}
              >
                <RunBadge status={run.status} />
                <span className="text-sm text-text tabular">
                  {new Date(run.createdAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "medium",
                  })}
                </span>
                <span>{triggerName(run.triggerKind)}</span>
                {run.finishedAt === null || run.startedAt === null ? null : (
                  <span className="tabular">
                    {String(Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)))} ms
                  </span>
                )}
                <span className="ml-auto flex items-center gap-1 font-medium text-text">
                  {open === run.id ? "Hide steps" : "Show steps"}
                  <ChevronDown
                    aria-hidden="true"
                    className={`size-3.5 transition-transform ${open === run.id ? "rotate-180" : ""}`}
                  />
                </span>
              </button>
              {open === run.id ? (
                <div className="animate-fade-in border-t border-border bg-surface-2/40 px-4 py-4">
                  <RunDetail workflowId={workflowId} run={run} graph={graph} onChanged={refresh} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {nextCursor === null || runs === null || runs.length === 0 ? null : (
        <button
          type="button"
          className="btn btn-ghost btn-sm self-center"
          disabled={loadingMore}
          onClick={loadMore}
        >
          {loadingMore ? "Loading…" : "Show older runs"}
        </button>
      )}
    </section>
  );
}
