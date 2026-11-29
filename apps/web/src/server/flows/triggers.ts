import {
  agentFlowOwner,
  createWorkflowRun,
  type FlowTenant,
  workflowsForDataChange,
} from "@delegate/db/agent-flows";

import type { TriggerConfig } from "@/lib/flows/graph";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import type { AgentRunInfo, MessageSource } from "./agent-events";
import { readAgentOutcome } from "./agent-run";
import { type DataChangeOp, DataChangeOpSchema } from "./data";
import { type FlowDeps, flowDeps } from "./deps";
import type { AgentTask, TaskRun } from "./tasks";
import { listWorkflows, readWorkflow, type Workflow } from "./workflows";

export const WORKFLOW_RUNS_PER_MINUTE = 10;
export const WORKFLOW_ACTIVE_RUNS = 10;
export const TRIGGER_PAYLOAD_MAX_BYTES = 48 * 1024;

export type StartWorkflowResult =
  | { ok: true; runId: string }
  | { ok: false; reason: "disabled" | "per_minute" | "active" | "too_large"; message: string };

const REFUSALS = {
  disabled: "This workflow is turned off.",
  per_minute: `A workflow starts at most ${String(WORKFLOW_RUNS_PER_MINUTE)} runs a minute; try again shortly.`,
  active: `This workflow already has ${String(WORKFLOW_ACTIVE_RUNS)} runs in progress.`,
  too_large: "The trigger data is larger than 48 KB.",
} as const;

function refused(reason: keyof typeof REFUSALS): StartWorkflowResult {
  return { ok: false, reason, message: REFUSALS[reason] };
}

export async function startWorkflowRun(
  app: AppDatabase,
  session: GuestSession,
  workflow: Workflow,
  payload: Record<string, unknown>,
  deps: FlowDeps,
  options: { allowDisabled?: boolean } = {},
): Promise<StartWorkflowResult> {
  if (!workflow.enabled && options.allowDisabled !== true) return refused("disabled");
  const triggerPayload = { kind: workflow.trigger.kind, ...payload };
  if (
    new TextEncoder().encode(JSON.stringify(triggerPayload)).byteLength > TRIGGER_PAYLOAD_MAX_BYTES
  )
    return refused("too_large");
  const created = await createWorkflowRun(
    app.db,
    session,
    {
      workflowId: workflow.id,
      triggerKind: workflow.trigger.kind,
      triggerPayload,
      graph: workflow.graph,
      graphVersion: workflow.version,
    },
    { perMinute: WORKFLOW_RUNS_PER_MINUTE, active: WORKFLOW_ACTIVE_RUNS },
  );
  if (!created.ok) return refused(created.reason);
  const runId = created.run.id;
  deps.api.schedule(async () => {
    try {
      const { processWorkflowRun } = await import("./engine");
      await processWorkflowRun(app, session, runId, deps);
    } catch (error) {
      console.error(
        "workflow run failed to start",
        runId,
        error instanceof Error ? error.name : "",
      );
      await deps.queue.enqueue({ kind: "run", runId, wake: 1 }).catch(() => undefined);
    }
  });
  return { ok: true, runId };
}

async function fireEach(
  app: AppDatabase,
  session: GuestSession,
  workflows: readonly Workflow[],
  payload: (workflow: Workflow) => Record<string, unknown> | null,
  deps: FlowDeps,
): Promise<number> {
  let started = 0;
  for (const workflow of workflows) {
    const data = payload(workflow);
    if (data === null) continue;
    const result = await startWorkflowRun(app, session, workflow, data, deps);
    if (result.ok) started += 1;
    else console.warn("workflow trigger refused", workflow.id, result.reason);
  }
  return started;
}

function triggered<K extends TriggerConfig["kind"]>(
  workflow: Workflow,
  kind: K,
): Extract<TriggerConfig, { kind: K }> | null {
  return workflow.trigger.kind === kind
    ? (workflow.trigger as Extract<TriggerConfig, { kind: K }>)
    : null;
}

export async function fireMessageWorkflows(
  app: AppDatabase,
  session: GuestSession,
  info: AgentRunInfo & { message: string; source: MessageSource },
  api: ApiDeps,
  deps: FlowDeps = flowDeps(api),
): Promise<number> {
  const workflows = await listWorkflows(app, session, {
    agentId: info.agentId,
    triggerKind: "message",
    enabledOnly: true,
  });
  return fireEach(
    app,
    session,
    workflows,
    (workflow) => {
      const trigger = triggered(workflow, "message");
      if (trigger === null || !trigger.sources.includes(info.source)) return null;
      return {
        message: info.message,
        source: info.source,
        agentId: info.agentId,
        runId: info.runId,
      };
    },
    deps,
  );
}

function statusMatches(
  wanted: "any" | "succeeded" | "failed",
  actual: "succeeded" | "failed",
): boolean {
  return wanted === "any" || wanted === actual;
}

export async function fireRunFinishedWorkflows(
  app: AppDatabase,
  session: GuestSession,
  info: AgentRunInfo,
  api: ApiDeps,
  deps: FlowDeps = flowDeps(api),
): Promise<number> {
  const workflows = await listWorkflows(app, session, { triggerKind: "event", enabledOnly: true });
  const interested = workflows.filter((workflow) => {
    const trigger = triggered(workflow, "event");
    return (
      trigger !== null &&
      trigger.event === "agent.run.finished" &&
      (trigger.agentId === null || trigger.agentId === info.agentId)
    );
  });
  if (interested.length === 0) return 0;
  const outcome = await readAgentOutcome(app, session, info.runId);
  if (outcome.status === "pending") return 0;
  const status = outcome.status === "done" ? "succeeded" : "failed";
  return fireEach(
    app,
    session,
    interested,
    (workflow) => {
      const trigger = triggered(workflow, "event");
      if (trigger === null || !statusMatches(trigger.status, status)) return null;
      return {
        event: "agent.run.finished",
        agentId: info.agentId,
        runId: info.runId,
        status,
        output: outcome.status === "done" ? outcome.text : null,
        error: outcome.status === "failed" ? outcome.error : null,
      };
    },
    deps,
  );
}

export async function fireTaskDoneWorkflows(
  app: AppDatabase,
  session: GuestSession,
  task: AgentTask,
  run: TaskRun,
  deps: FlowDeps,
): Promise<number> {
  if (run.status !== "done" && run.status !== "failed") return 0;
  const status = run.status === "done" ? "succeeded" : "failed";
  const workflows = await listWorkflows(app, session, { triggerKind: "event", enabledOnly: true });
  return fireEach(
    app,
    session,
    workflows,
    (workflow) => {
      const trigger = triggered(workflow, "event");
      if (trigger?.event !== "task.done") return null;
      if (trigger.taskId !== null && trigger.taskId !== task.id) return null;
      if (trigger.agentId !== null && trigger.agentId !== task.agentId) return null;
      if (!statusMatches(trigger.status, status)) return null;
      return {
        event: "task.done",
        taskId: task.id,
        agentId: task.agentId,
        taskRunId: run.id,
        runId: run.runId,
        status,
        output: run.output,
        error: run.error,
      };
    },
    deps,
  );
}

export async function emitDataChange(
  projectId: string,
  table: string,
  op: DataChangeOp,
  row: Record<string, unknown>,
  deps?: FlowDeps,
): Promise<number> {
  const operation = DataChangeOpSchema.parse(op);
  const flows = deps ?? flowDeps((await import("../deps")).apiDeps());
  const app = await flows.api.app();
  const subscribers = await workflowsForDataChange(app.db, projectId, table, operation);
  let started = 0;
  for (const subscriber of subscribers) {
    const session = subscriber.tenant;
    const workflow = await readWorkflow(app, session, subscriber.workflowId);
    if (workflow === null) continue;
    const result = await startWorkflowRun(
      app,
      session,
      workflow,
      { projectId, table, op: operation, row },
      flows,
    );
    if (result.ok) started += 1;
  }
  return started;
}

export async function ownerOf(
  app: AppDatabase,
  kind: "task" | "workflow" | "workflow_run",
  id: string,
): Promise<FlowTenant | null> {
  return agentFlowOwner(app.db, kind, id);
}
