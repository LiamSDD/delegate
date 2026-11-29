import { z } from "zod";

import {
  type EdgePort,
  EDGE_PORTS,
  FLOW_LIMITS,
  type FlowGraph,
  triggerOf,
} from "@/lib/flows/graph";

export interface FlowEvent {
  seq: number;
  type: string;
  nodeId: string | null;
  payload: Record<string, unknown>;
  at: Date;
}

export interface StepRecord {
  status: "succeeded" | "failed";
  output: unknown;
  error: string | null;
}

export interface CurrentStep {
  nodeId: string;
  attempt: number;
  started: boolean;
  startedAt: Date | null;
  dispatched: Record<string, unknown> | null;
  items: Map<number, unknown>;
  itemDispatches: Map<number, Record<string, unknown>>;
  waitingUntil: Date | null;
  retryAt: Date | null;
  lastError: string | null;
}

export interface ReplayState {
  queue: string[];
  done: Set<string>;
  skipped: Set<string>;
  taken: Set<string>;
  steps: Record<string, StepRecord>;
  attempts: number;
  current: CurrentStep | null;
  finished: { status: "succeeded" | "failed" | "cancelled"; error: string | null } | null;
  stopError: { nodeId: string; error: string } | null;
  lastSeq: number;
}

export type NextAction =
  | { kind: "finished" }
  | { kind: "succeed" }
  | { kind: "fail"; error: string }
  | { kind: "wait"; until: Date; nodeId: string }
  | { kind: "end-wait"; nodeId: string; until: Date }
  | { kind: "run"; nodeId: string; attempt: number; resume: CurrentStep | null };

const PortSchema = z.enum(EDGE_PORTS);
const IsoDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

function resolveTargets(state: ReplayState, graph: FlowGraph, targets: readonly string[]): void {
  for (const target of targets) {
    if (state.done.has(target) || state.skipped.has(target) || state.queue.includes(target))
      continue;
    const incoming = graph.edges.filter((edge) => edge.target === target);
    const settled = incoming.every(
      (edge) => state.done.has(edge.source) || state.skipped.has(edge.source),
    );
    if (!settled) continue;
    if (incoming.some((edge) => state.taken.has(edge.id))) {
      state.queue.push(target);
      continue;
    }
    state.skipped.add(target);
    resolveTargets(
      state,
      graph,
      graph.edges.filter((edge) => edge.source === target).map((edge) => edge.target),
    );
  }
}

function route(state: ReplayState, graph: FlowGraph, nodeId: string, port: EdgePort): void {
  const outgoing = graph.edges.filter((edge) => edge.source === nodeId);
  for (const edge of outgoing) if (edge.port === port) state.taken.add(edge.id);
  resolveTargets(state, graph, [...new Set(outgoing.map((edge) => edge.target))]);
}

function freshCurrent(nodeId: string): CurrentStep {
  return {
    nodeId,
    attempt: 0,
    started: false,
    startedAt: null,
    dispatched: null,
    items: new Map(),
    itemDispatches: new Map(),
    waitingUntil: null,
    retryAt: null,
    lastError: null,
  };
}

function currentFor(state: ReplayState, nodeId: string): CurrentStep {
  if (state.current?.nodeId !== nodeId) state.current = freshCurrent(nodeId);
  return state.current;
}

function settle(state: ReplayState, graph: FlowGraph, nodeId: string, port: EdgePort): void {
  state.done.add(nodeId);
  state.queue = state.queue.filter((id) => id !== nodeId);
  state.current = null;
  route(state, graph, nodeId, port);
}

export function replayFlowRun(graph: FlowGraph, events: readonly FlowEvent[]): ReplayState {
  const state: ReplayState = {
    queue: [],
    done: new Set(),
    skipped: new Set(),
    taken: new Set(),
    steps: {},
    attempts: 0,
    current: null,
    finished: null,
    stopError: null,
    lastSeq: 0,
  };
  const trigger = triggerOf(graph).id;
  state.done.add(trigger);
  route(state, graph, trigger, "next");
  for (const event of events) {
    state.lastSeq = event.seq;
    if (state.finished?.status === "cancelled") continue;
    const nodeId = event.nodeId;
    const payload = event.payload;
    switch (event.type) {
      case "run.succeeded":
        state.finished = { status: "succeeded", error: null };
        break;
      case "run.cancelled":
        state.finished = {
          status: "cancelled",
          error: typeof payload.reason === "string" ? payload.reason : "The run was cancelled.",
        };
        break;
      case "run.failed":
        state.finished = {
          status: "failed",
          error: typeof payload.error === "string" ? payload.error : "The run failed.",
        };
        break;
      case "step.started": {
        if (nodeId === null) break;
        const current = currentFor(state, nodeId);
        current.attempt = z
          .int()
          .catch(current.attempt + 1)
          .parse(payload.attempt);
        current.started = true;
        current.startedAt = event.at;
        current.dispatched = null;
        current.retryAt = null;
        current.waitingUntil = null;
        state.attempts += 1;
        break;
      }
      case "step.dispatched": {
        if (nodeId === null) break;
        const current = currentFor(state, nodeId);
        const index = z
          .int()
          .nullable()
          .catch(null)
          .parse(payload.index ?? null);
        if (index === null) current.dispatched = payload;
        else current.itemDispatches.set(index, payload);
        break;
      }
      case "step.item": {
        if (nodeId === null) break;
        const current = currentFor(state, nodeId);
        const index = z.int().min(0).catch(-1).parse(payload.index);
        if (index >= 0) {
          current.items.set(index, payload.output);
          current.itemDispatches.delete(index);
        }
        break;
      }
      case "step.waiting": {
        if (nodeId === null) break;
        const until = IsoDate.safeParse(payload.until);
        if (until.success) currentFor(state, nodeId).waitingUntil = until.data;
        break;
      }
      case "step.succeeded": {
        if (nodeId === null) break;
        state.steps[nodeId] = { status: "succeeded", output: payload.output ?? null, error: null };
        settle(state, graph, nodeId, PortSchema.catch("next").parse(payload.port));
        break;
      }
      case "step.failed": {
        if (nodeId === null) break;
        const error = typeof payload.error === "string" ? payload.error : "The step failed.";
        const retryAt = IsoDate.nullable()
          .catch(null)
          .parse(payload.retryAt ?? null);
        if (retryAt !== null) {
          const current = currentFor(state, nodeId);
          current.started = false;
          current.dispatched = null;
          current.retryAt = retryAt;
          current.lastError = error;
          break;
        }
        state.steps[nodeId] = { status: "failed", output: null, error };
        const handlers = graph.edges.filter(
          (edge) => edge.source === nodeId && edge.port === "error",
        );
        if (handlers.length === 0) {
          state.stopError = { nodeId, error };
          state.done.add(nodeId);
          state.queue = state.queue.filter((id) => id !== nodeId);
          state.current = null;
        } else settle(state, graph, nodeId, "error");
        break;
      }
      default:
        break;
    }
  }
  return state;
}

export function nextFlowAction(state: ReplayState, now: Date): NextAction {
  if (state.finished !== null) return { kind: "finished" };
  if (state.stopError !== null) return { kind: "fail", error: state.stopError.error };
  const head = state.queue[0];
  if (head === undefined) return { kind: "succeed" };
  const current = state.current?.nodeId === head ? state.current : null;
  if (current?.waitingUntil !== null && current?.waitingUntil !== undefined) {
    if (current.waitingUntil.getTime() > now.getTime())
      return { kind: "wait", until: current.waitingUntil, nodeId: head };
    return { kind: "end-wait", nodeId: head, until: current.waitingUntil };
  }
  if (current?.started === true)
    return { kind: "run", nodeId: head, attempt: current.attempt, resume: current };
  if (state.attempts >= FLOW_LIMITS.runSteps)
    return {
      kind: "fail",
      error: `The run reached its cap of ${String(FLOW_LIMITS.runSteps)} step attempts.`,
    };
  if (
    current?.retryAt !== null &&
    current?.retryAt !== undefined &&
    current.retryAt.getTime() > now.getTime()
  )
    return { kind: "wait", until: current.retryAt, nodeId: head };
  return { kind: "run", nodeId: head, attempt: (current?.attempt ?? 0) + 1, resume: current };
}
