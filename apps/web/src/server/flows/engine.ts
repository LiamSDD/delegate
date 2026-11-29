import {
  ACTIVE_WORKFLOW_RUN_STATUSES,
  acquireWorkflowLease,
  type AgentWorkflowRunRow,
  appendWorkflowEvents,
  getAgentWorkflow,
  getWorkflowRun,
  listWorkflowRuns,
  readWorkflowEvents,
  releaseWorkflowLease,
  updateWorkflowRun,
  type WorkflowEventDraft,
} from "@delegate/db/agent-flows";
import { redactPii } from "@delegate/runtime";
import { z } from "zod";

import { type FlowGraph, FlowGraphSchema, nodeById, type StepNode } from "@/lib/flows/graph";
import type { FlowScope } from "@/lib/flows/template";

import { cancelRun } from "../api";
import type { AppDatabase } from "../db";
import { getRunRecord } from "../runs";
import type { GuestSession } from "../session";
import type { FlowDeps } from "./deps";
import { type FlowEvent, nextFlowAction, replayFlowRun, type ReplayState } from "./replay";
import { runStep, stepInput, StepFailure, type StepResult } from "./steps";
import { openNodeSecrets } from "./workflows";

export const RETRY_BASE_MS = 2_000;
export const RETRY_MAX_MS = 60_000;
export const INLINE_WAIT_MAX_MS = 20_000;
export const LEASE_GRACE_MS = 60_000;
export const BUSY_RETRY_MS = 15_000;
const MAX_ERROR_CHARS = 600;
const MAX_VALUE_CHARS = 40_000;

export type ProcessOutcome =
  "succeeded" | "failed" | "cancelled" | "waiting" | "yielded" | "busy" | "missing" | "finished";

export const CANCEL_REASONS = {
  user: "Cancelled by you.",
  disabled: "Cancelled because the workflow was turned off.",
  archived: "Cancelled because the workflow was archived.",
} as const;
export type CancelReason = keyof typeof CANCEL_REASONS;

function clip(text: string, max = MAX_ERROR_CHARS): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function publicError(error: unknown): string {
  if (error instanceof StepFailure) return clip(redactPii(error.message).text);
  return "The step failed on the server.";
}

function bounded(value: unknown): unknown {
  const text = JSON.stringify(value ?? null);
  if (text.length <= MAX_VALUE_CHARS) return value ?? null;
  return { truncated: true, preview: text.slice(0, MAX_VALUE_CHARS) };
}

export function retryDelayMs(attempt: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

function eventsOf(rows: Awaited<ReturnType<typeof readWorkflowEvents>>): FlowEvent[] {
  return rows.map((row) => ({
    seq: row.seq,
    type: row.type,
    nodeId: row.nodeId,
    payload: row.payload,
    at: row.at,
  }));
}

export function flowScope(
  run: AgentWorkflowRunRow,
  workflowName: string,
  state: ReplayState,
): FlowScope {
  const steps: Record<string, unknown> = {};
  for (const [id, record] of Object.entries(state.steps))
    steps[id] = { output: record.output, error: record.error, status: record.status };
  return {
    trigger: run.triggerPayload,
    steps,
    workflow: { id: run.workflowId, name: workflowName },
    run: { id: run.id, startedAt: (run.startedAt ?? run.createdAt).toISOString() },
  };
}

interface RunHandle {
  app: AppDatabase;
  session: GuestSession;
  run: AgentWorkflowRunRow;
  graph: FlowGraph;
  deps: FlowDeps;
}

async function append(handle: RunHandle, events: WorkflowEventDraft[]): Promise<void> {
  await appendWorkflowEvents(handle.app.db, handle.session, handle.run.id, events);
}

async function finish(
  handle: RunHandle,
  status: "succeeded" | "failed",
  error: string | null,
): Promise<ProcessOutcome> {
  const settled = await updateWorkflowRun(
    handle.app.db,
    handle.session,
    handle.run.id,
    { status, error, wakeAt: null, finishedAt: handle.deps.now() },
    { from: ACTIVE_WORKFLOW_RUN_STATUSES },
  );
  if (!settled) return "cancelled";
  await append(handle, [
    {
      type: status === "succeeded" ? "run.succeeded" : "run.failed",
      nodeId: null,
      payload: error === null ? {} : { error },
    },
  ]);
  return status;
}

async function park(
  handle: RunHandle,
  until: Date,
  reason: "waiting" | "time_budget" | "pending",
  wake: number,
): Promise<void> {
  await append(handle, [
    { type: "run.yielded", nodeId: null, payload: { reason, until: until.toISOString() } },
  ]);
  const parked = await updateWorkflowRun(
    handle.app.db,
    handle.session,
    handle.run.id,
    { status: reason === "waiting" ? "waiting" : "running", wakeAt: until },
    { from: ACTIVE_WORKFLOW_RUN_STATUSES },
  );
  if (!parked) return;
  try {
    await handle.deps.queue.enqueue({ kind: "run", runId: handle.run.id, wake }, until);
  } catch (error) {
    console.error(
      "workflow continuation enqueue failed",
      handle.run.id,
      error instanceof Error ? error.name : "",
    );
  }
}

async function executeNode(
  handle: RunHandle,
  state: ReplayState,
  node: StepNode,
  attempt: number,
  fresh: boolean,
  deadline: number,
  workflowName: string,
  secretsRow: Parameters<typeof openNodeSecrets>[0],
): Promise<StepResult | "failed"> {
  const scope = flowScope(handle.run, workflowName, state);
  const current = state.current?.nodeId === node.id ? state.current : null;
  const startedAt = fresh ? handle.deps.now() : (current?.startedAt ?? handle.deps.now());
  if (fresh)
    await append(handle, [
      {
        type: "step.started",
        nodeId: node.id,
        payload: { attempt, kind: node.step.kind, input: bounded(stepInput(node, scope)) },
      },
    ]);
  try {
    const result = await runStep({
      app: handle.app,
      session: handle.session,
      deps: handle.deps,
      node,
      scope,
      secrets: openNodeSecrets(secretsRow, node.id, handle.deps.secrets()),
      deadline,
      startedAt,
      dispatched: fresh ? null : (current?.dispatched ?? null),
      items: current?.items ?? new Map(),
      itemDispatches: current?.itemDispatches ?? new Map(),
      dispatch: (payload) =>
        append(handle, [
          { type: "step.dispatched", nodeId: node.id, payload: { attempt, ...payload } },
        ]),
      recordItem: (index, output) =>
        append(handle, [
          { type: "step.item", nodeId: node.id, payload: { index, output: bounded(output) } },
        ]),
    });
    if (result.status === "done")
      await append(handle, [
        {
          type: "step.succeeded",
          nodeId: node.id,
          payload: {
            attempt,
            port: result.port,
            output: bounded(result.output),
            durationMs: handle.deps.now().getTime() - startedAt.getTime(),
          },
        },
      ]);
    if (result.status === "waiting")
      await append(handle, [
        { type: "step.waiting", nodeId: node.id, payload: { until: result.until.toISOString() } },
      ]);
    return result;
  } catch (error) {
    if (!(error instanceof StepFailure))
      console.error(
        "workflow step crashed",
        handle.run.id,
        node.id,
        error instanceof Error ? error.name : "",
      );
    const retry = attempt <= node.retries;
    const retryAt = retry ? new Date(handle.deps.now().getTime() + retryDelayMs(attempt)) : null;
    await append(handle, [
      {
        type: "step.failed",
        nodeId: node.id,
        payload: {
          attempt,
          error: publicError(error),
          durationMs: handle.deps.now().getTime() - startedAt.getTime(),
          retryAt: retryAt?.toISOString() ?? null,
        },
      },
    ]);
    return "failed";
  }
}

async function kickNextQueued(handle: Pick<RunHandle, "app" | "session" | "run" | "deps">) {
  const runs = await listWorkflowRuns(handle.app.db, handle.session, handle.run.workflowId, 20, {
    statuses: ["queued"],
  });
  const next = runs.filter((run) => run.id !== handle.run.id).at(-1);
  if (next === undefined) return;
  try {
    await handle.deps.queue.enqueue({ kind: "run", runId: next.id, wake: 0 });
  } catch (error) {
    console.error(
      "queued workflow run enqueue failed",
      next.id,
      error instanceof Error ? error.name : "",
    );
  }
}

export async function processWorkflowRun(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
  deps: FlowDeps,
): Promise<ProcessOutcome> {
  const run = await getWorkflowRun(app.db, session, runId);
  if (run === null) return "missing";
  if (run.status === "succeeded" || run.status === "failed" || run.status === "cancelled")
    return "finished";
  const workflowRow = await getAgentWorkflow(app.db, session, run.workflowId);
  const graph = FlowGraphSchema.safeParse(run.graph);
  const handle: RunHandle = {
    app,
    session,
    run,
    graph: graph.success ? graph.data : { nodes: [], edges: [] },
    deps,
  };
  if (workflowRow === null) {
    const cancelled = await cancelWorkflowRun(app, session, run.id, deps, "archived");
    return cancelled === "cancelled" ? "cancelled" : "finished";
  }
  if (!graph.success)
    return finish(handle, "failed", "The workflow's saved graph no longer parses.");
  const startedAt = deps.now();
  const deadline = startedAt.getTime() + deps.sliceMs;
  const leased = await acquireWorkflowLease(
    app.db,
    session,
    run.workflowId,
    run.id,
    startedAt,
    new Date(deadline + LEASE_GRACE_MS),
  );
  if (!leased) {
    try {
      await deps.queue.enqueue(
        { kind: "run", runId: run.id, wake: Math.floor(startedAt.getTime() / BUSY_RETRY_MS) },
        new Date(startedAt.getTime() + BUSY_RETRY_MS),
      );
    } catch (error) {
      console.error(
        "busy workflow run enqueue failed",
        run.id,
        error instanceof Error ? error.name : "",
      );
    }
    return "busy";
  }
  let outcome: ProcessOutcome;
  try {
    if (run.status === "queued" || run.startedAt === null)
      await updateWorkflowRun(
        app.db,
        session,
        run.id,
        { status: "running", startedAt: run.startedAt ?? startedAt, wakeAt: null },
        { from: ACTIVE_WORKFLOW_RUN_STATUSES },
      );
    let events = eventsOf(await readWorkflowEvents(app.db, session, run.id));
    if (events.length === 0) {
      await append(handle, [
        { type: "run.started", nodeId: null, payload: { trigger: run.triggerKind } },
      ]);
      events = eventsOf(await readWorkflowEvents(app.db, session, run.id));
    }
    for (;;) {
      const state = replayFlowRun(handle.graph, events);
      const now = deps.now();
      const action = nextFlowAction(state, now);
      if (action.kind === "finished") {
        outcome = state.finished?.status ?? "finished";
        break;
      }
      if (action.kind === "succeed") {
        outcome = await finish(handle, "succeeded", null);
        break;
      }
      if (action.kind === "fail") {
        outcome = await finish(handle, "failed", clip(action.error));
        break;
      }
      if (action.kind === "end-wait") {
        await append(handle, [
          {
            type: "step.succeeded",
            nodeId: action.nodeId,
            payload: {
              attempt: state.current?.attempt ?? 1,
              port: "next",
              output: { waitedUntil: action.until.toISOString() },
              durationMs: 0,
            },
          },
        ]);
        events = eventsOf(await readWorkflowEvents(app.db, session, run.id));
        continue;
      }
      if (action.kind === "wait") {
        const wait = action.until.getTime() - now.getTime();
        if (wait <= INLINE_WAIT_MAX_MS && action.until.getTime() < deadline) {
          await deps.sleep(Math.max(0, wait));
          continue;
        }
        await park(handle, action.until, "waiting", state.lastSeq + 1);
        outcome = "waiting";
        break;
      }
      if (now.getTime() >= deadline) {
        await park(handle, new Date(now.getTime() + 1_000), "time_budget", state.lastSeq + 1);
        outcome = "yielded";
        break;
      }
      const node = nodeById(handle.graph, action.nodeId);
      if (node?.kind !== "step") {
        outcome = await finish(handle, "failed", "The workflow graph points at a missing step.");
        break;
      }
      const fresh = action.resume?.started !== true;
      const result = await executeNode(
        handle,
        state,
        node,
        action.attempt,
        fresh,
        deadline,
        workflowRow.name,
        workflowRow,
      );
      if (result !== "failed" && result.status === "pending") {
        const refreshed = eventsOf(await readWorkflowEvents(app.db, session, run.id));
        await park(handle, result.recheckAt, "pending", (refreshed.at(-1)?.seq ?? 0) + 1);
        outcome = "yielded";
        break;
      }
      events = eventsOf(await readWorkflowEvents(app.db, session, run.id));
    }
  } finally {
    await releaseWorkflowLease(app.db, session, run.workflowId, run.id).catch((error: unknown) => {
      console.error(
        "workflow lease release failed",
        run.id,
        error instanceof Error ? error.name : "",
      );
    });
  }
  if (outcome === "succeeded" || outcome === "failed" || outcome === "waiting")
    await kickNextQueued(handle).catch(() => undefined);
  return outcome;
}

const DispatchedRunSchema = z.object({ runId: z.uuid() });

function dispatchedRunIds(state: ReplayState): string[] {
  const current = state.current;
  if (current === null) return [];
  return [current.dispatched, ...current.itemDispatches.values()].flatMap((payload) => {
    const parsed = DispatchedRunSchema.safeParse(payload);
    return parsed.success ? [parsed.data.runId] : [];
  });
}

export async function cancelWorkflowRun(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
  deps: FlowDeps,
  reason: CancelReason,
): Promise<"cancelled" | "finished" | "missing"> {
  const run = await getWorkflowRun(app.db, session, runId);
  if (run === null) return "missing";
  const message = CANCEL_REASONS[reason];
  const stopped = await updateWorkflowRun(
    app.db,
    session,
    run.id,
    { status: "cancelled", error: message, wakeAt: null, finishedAt: deps.now() },
    { from: ACTIVE_WORKFLOW_RUN_STATUSES },
  );
  if (!stopped) return "finished";
  await appendWorkflowEvents(app.db, session, run.id, [
    { type: "run.cancelled", nodeId: null, payload: { reason: message, by: reason } },
  ]);
  const graph = FlowGraphSchema.safeParse(run.graph);
  if (graph.success) {
    const state = replayFlowRun(
      graph.data,
      eventsOf(await readWorkflowEvents(app.db, session, run.id)),
    );
    for (const dispatched of dispatchedRunIds(state)) {
      const record = await getRunRecord(app, session.userId, dispatched);
      if (record === null) continue;
      await cancelRun(app, session, record, deps.api).catch((error: unknown) => {
        console.error(
          "cancelling a workflow step's run failed",
          dispatched,
          error instanceof Error ? error.name : "",
        );
      });
    }
  }
  await kickNextQueued({ app, session, run, deps }).catch(() => undefined);
  return "cancelled";
}

export async function cancelActiveWorkflowRuns(
  app: AppDatabase,
  session: GuestSession,
  workflowId: string,
  deps: FlowDeps,
  reason: Exclude<CancelReason, "user">,
): Promise<number> {
  const active = await listWorkflowRuns(app.db, session, workflowId, 50, {
    statuses: ACTIVE_WORKFLOW_RUN_STATUSES,
  });
  let cancelled = 0;
  for (const run of active)
    if ((await cancelWorkflowRun(app, session, run.id, deps, reason)) === "cancelled")
      cancelled += 1;
  return cancelled;
}
