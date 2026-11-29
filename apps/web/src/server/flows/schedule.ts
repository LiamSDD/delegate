import { claimTaskTick, claimWorkflowTick, dueAgentFlows } from "@delegate/db/agent-flows";
import { z } from "zod";

import { isFlowsEnabled } from "@/flags";
import { nextScheduledTick } from "@/lib/flows/schedule";

import { type ApiDeps, NO_STORE } from "../api";
import type { AppDatabase } from "../db";
import { type FlowDeps, flowDeps } from "./deps";
import { processWorkflowRun } from "./engine";
import type { FlowMessage } from "./queue";
import { readTask, runTask, scheduleTaskTick } from "./tasks";
import { ownerOf, startWorkflowRun } from "./triggers";
import { readWorkflow } from "./workflows";

const TRAFFIC_SWEEP_EVERY_MS = 10 * 60 * 1000;

async function enqueueTick(
  target: "task" | "workflow",
  id: string,
  dueAt: Date,
  deps: FlowDeps,
): Promise<void> {
  if (target === "task") {
    await scheduleTaskTick(id, dueAt, deps);
    return;
  }
  try {
    await deps.queue.enqueue({ kind: "tick", target, id, dueAt: dueAt.toISOString() }, dueAt);
  } catch (error) {
    console.error("workflow tick enqueue failed", id, error instanceof Error ? error.name : "");
  }
}

export type TickOutcome = "fired" | "early" | "stale" | "missing" | "refused";

export async function fireTaskTick(
  app: AppDatabase,
  id: string,
  dueAt: Date,
  deps: FlowDeps,
): Promise<TickOutcome> {
  const owner = await ownerOf(app, "task", id);
  if (owner === null) return "missing";
  const task = await readTask(app, owner, id);
  const schedule = task?.spec.schedule ?? null;
  if (task === null || schedule === null) return "missing";
  if (task.nextRunAt?.getTime() !== dueAt.getTime()) return "stale";
  const now = deps.now();
  if (dueAt.getTime() > now.getTime()) {
    await enqueueTick("task", id, dueAt, deps);
    return "early";
  }
  const next = nextScheduledTick(schedule, now);
  if (!(await claimTaskTick(app.db, owner, id, dueAt, next))) return "stale";
  await enqueueTick("task", id, next, deps);
  await runTask(app, owner, task, "schedule", deps);
  return "fired";
}

export async function fireWorkflowTick(
  app: AppDatabase,
  id: string,
  dueAt: Date,
  deps: FlowDeps,
): Promise<TickOutcome> {
  const owner = await ownerOf(app, "workflow", id);
  if (owner === null) return "missing";
  const workflow = await readWorkflow(app, owner, id);
  if (workflow?.trigger.kind !== "schedule" || !workflow.enabled) return "missing";
  if (workflow.nextRunAt?.getTime() !== dueAt.getTime()) return "stale";
  const now = deps.now();
  if (dueAt.getTime() > now.getTime()) {
    await enqueueTick("workflow", id, dueAt, deps);
    return "early";
  }
  const next = nextScheduledTick(workflow.trigger.schedule, now);
  if (!(await claimWorkflowTick(app.db, owner, id, dueAt, next))) return "stale";
  await enqueueTick("workflow", id, next, deps);
  const started = await startWorkflowRun(
    app,
    owner,
    workflow,
    { firedAt: dueAt.toISOString(), ranAt: now.toISOString() },
    deps,
  );
  return started.ok ? "fired" : "refused";
}

export async function processFlowMessage(message: FlowMessage, deps: FlowDeps): Promise<string> {
  const app = await deps.api.app();
  if (message.kind === "webhook") {
    const { flushDueDeliveries } = await import("../webhooks/dispatch");
    const flushed = await flushDueDeliveries(app, {
      workspaceId: message.workspaceId,
      userId: message.userId,
    });
    return flushed.claimed === 0 ? "nothing_due" : "flushed";
  }
  if (message.kind === "tick") {
    const dueAt = new Date(message.dueAt);
    if (message.target === "agent") {
      const { fireAgentTick } = await import("../agents/schedule");
      return fireAgentTick(app, dueAt, deps);
    }
    return message.target === "task"
      ? fireTaskTick(app, message.id, dueAt, deps)
      : fireWorkflowTick(app, message.id, dueAt, deps);
  }
  const owner = await ownerOf(app, "workflow_run", message.runId);
  if (owner === null) return "missing";
  return processWorkflowRun(app, owner, message.runId, deps);
}

export interface FlowSweepReport {
  checked: number;
  fired: number;
}

export async function runDueFlows(deps: FlowDeps, limit = 50): Promise<FlowSweepReport> {
  const app = await deps.api.app();
  const due = await dueAgentFlows(app.db, deps.now(), limit);
  let fired = 0;
  for (const item of due) {
    try {
      const outcome =
        item.kind === "workflow_run"
          ? await processFlowMessage({ kind: "run", runId: item.id, wake: 0 }, deps)
          : await processFlowMessage(
              { kind: "tick", target: item.kind, id: item.id, dueAt: item.dueAt.toISOString() },
              deps,
            );
      if (outcome === "fired" || outcome === "succeeded" || outcome === "waiting") fired += 1;
    } catch (error) {
      console.error(
        "due flow failed",
        item.kind,
        item.id,
        error instanceof Error ? error.name : "",
      );
    }
  }
  return { checked: due.length, fired };
}

const sweepHolder = globalThis as typeof globalThis & { __delegateFlowSweepAt?: number };

export function sweepFlowsOnTraffic(
  api: ApiDeps,
  env: Record<string, string | undefined> = process.env,
): void {
  if (!isFlowsEnabled(env)) return;
  const at = (api.now?.() ?? new Date()).getTime();
  if (at - (sweepHolder.__delegateFlowSweepAt ?? 0) < TRAFFIC_SWEEP_EVERY_MS) return;
  sweepHolder.__delegateFlowSweepAt = at;
  api.schedule(async () => {
    try {
      await runDueFlows(flowDeps(api, env));
    } catch (error) {
      console.error("flows traffic sweep failed", error instanceof Error ? error.name : "");
    }
  });
}

export async function withDueFlows(
  response: Response,
  api: ApiDeps,
  env: Record<string, string | undefined> = process.env,
): Promise<Response> {
  if (response.status !== 200 || !isFlowsEnabled(env)) return response;
  const report = z.record(z.string(), z.unknown()).parse(await response.json());
  const flows = await runDueFlows(flowDeps(api, env), 200);
  return Response.json({ ...report, flows }, { status: 200, headers: NO_STORE });
}
