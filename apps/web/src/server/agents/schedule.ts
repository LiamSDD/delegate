import { claimScheduledAgent, dueScheduledAgents } from "@delegate/db/custom-agents";
import { type AgentSpec, nextScheduledFire } from "@delegate/runtime";
import { z } from "zod";

import { INTEROP, type InteropEnv, type InteropFeature, isInteropEnabled } from "@/flags";

import { type ApiDeps, NO_STORE } from "../api";
import type { AppDatabase } from "../db";
import type { FlowQueue } from "../flows/queue";
import { startAgentRun } from "./api";
import { agentStore } from "./store";

export function nextAgentTick(spec: AgentSpec, now: Date): Date | null {
  const schedule = spec.triggers.find((trigger) => trigger.kind === "schedule");
  return schedule === undefined ? null : nextScheduledFire(schedule, now);
}

export async function scheduleAgentTick(
  agentId: string,
  spec: AgentSpec,
  now: Date,
  queue: FlowQueue,
): Promise<Date | null> {
  const dueAt = nextAgentTick(spec, now);
  if (dueAt === null) return null;
  try {
    await queue.enqueue(
      { kind: "tick", target: "agent", id: agentId, dueAt: dueAt.toISOString() },
      dueAt,
    );
  } catch (error) {
    console.error(
      "agent schedule enqueue failed",
      agentId,
      error instanceof Error ? error.name : "",
    );
    return null;
  }
  return dueAt;
}

const TRAFFIC_SWEEP_EVERY_MS = 10 * 60 * 1000;

function scheduledMessage(spec: AgentSpec, fireAt: Date): string {
  const schedule = spec.triggers.find((trigger) => trigger.kind === "schedule");
  const when =
    schedule === undefined ? fireAt.toISOString() : `${schedule.time} ${schedule.timezone}`;
  return `This is your scheduled run for ${when} (${fireAt.toISOString()}). Do the work your instructions describe for this time.`;
}

export async function runDueScheduledAgents(
  app: AppDatabase,
  now: Date,
  deps: ApiDeps,
  queue?: FlowQueue,
): Promise<number> {
  const due = await dueScheduledAgents(app.db, now);
  let started = 0;
  for (const item of due) {
    if (item.createdBy === null) continue;
    try {
      const session = { userId: item.createdBy, workspaceId: item.workspaceId };
      const agent = await agentStore(app, session).get(item.agentId);
      if (agent === null) continue;
      if (!(await claimScheduledAgent(app.db, item.agentId, item.fireAt, now))) continue;
      const result = await startAgentRun(
        app,
        session,
        agent,
        { message: scheduledMessage(agent.spec, item.fireAt) },
        deps,
        {},
        { quota: "trigger", origin: { channel: "trigger", source: "schedule" } },
      );
      if (queue !== undefined) await scheduleAgentTick(agent.id, agent.spec, now, queue);
      if (result.ok) started += 1;
      else console.warn("scheduled agent run refused", item.agentId, result.response.status);
    } catch (error) {
      console.error(
        "scheduled agent run failed",
        item.agentId,
        error instanceof Error ? error.name : "",
      );
    }
  }
  return started;
}

export async function fireAgentTick(
  app: AppDatabase,
  dueAt: Date,
  deps: { api: ApiDeps; now: () => Date; queue: FlowQueue },
  env: InteropEnv = process.env,
  flags: Readonly<Record<InteropFeature, boolean>> = INTEROP,
): Promise<"fired" | "early" | "off"> {
  if (!isInteropEnabled("agentTriggers", env, flags)) return "off";
  const now = deps.now();
  if (dueAt.getTime() > now.getTime() + 1_000) return "early";
  const started = await runDueScheduledAgents(app, now, deps.api, deps.queue);
  return started > 0 ? "fired" : "early";
}

const sweepHolder = globalThis as typeof globalThis & { __delegateAgentScheduleAt?: number };

export function sweepScheduledAgentsOnTraffic(
  deps: ApiDeps,
  env: InteropEnv = process.env,
  flags: Readonly<Record<InteropFeature, boolean>> = INTEROP,
): void {
  if (!isInteropEnabled("agentTriggers", env, flags)) return;
  const at = (deps.now?.() ?? new Date()).getTime();
  const last = sweepHolder.__delegateAgentScheduleAt ?? 0;
  if (at - last < TRAFFIC_SWEEP_EVERY_MS) return;
  sweepHolder.__delegateAgentScheduleAt = at;
  deps.schedule(async () => {
    try {
      await runDueScheduledAgents(await deps.app(), new Date(at), deps);
    } catch (error) {
      console.error("scheduled agents sweep failed", error instanceof Error ? error.name : "");
    }
  });
}

export async function withScheduledAgents(
  response: Response,
  deps: ApiDeps,
  env: InteropEnv = process.env,
  flags: Readonly<Record<InteropFeature, boolean>> = INTEROP,
): Promise<Response> {
  if (response.status !== 200 || !isInteropEnabled("agentTriggers", env, flags)) return response;
  const report = z.record(z.string(), z.unknown()).parse(await response.json());
  const started = await runDueScheduledAgents(await deps.app(), deps.now?.() ?? new Date(), deps);
  return Response.json({ ...report, agents: { started } }, { status: 200, headers: NO_STORE });
}
