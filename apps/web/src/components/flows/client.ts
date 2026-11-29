import { z } from "zod";

import {
  FlowGraphSchema,
  type SecretInput,
  SecretHintsSchema,
  type WorkflowDraft,
} from "@/lib/flows/graph";
import { TaskOutputValueSchema, TaskSpecSchema, type TaskSpec } from "@/lib/flows/task";

const ErrorBody = z.object({
  error: z.object({ message: z.string(), issues: z.array(z.string()).optional() }),
});

export class FlowRequestError extends Error {
  override readonly name = "FlowRequestError";
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
  }
}

async function call<T extends z.ZodType>(
  schema: T,
  url: string,
  init: RequestInit = {},
): Promise<z.output<T>> {
  const response = await fetch(url, {
    ...init,
    headers: init.body === undefined ? {} : { "content-type": "application/json" },
  });
  if (!response.ok) {
    const body = ErrorBody.safeParse(await response.json().catch(() => null));
    throw new FlowRequestError(
      body.success ? body.data.error.message : `Request failed (${String(response.status)})`,
      body.success ? (body.data.error.issues ?? []) : [],
    );
  }
  if (response.status === 204) return schema.parse(null);
  return schema.parse(await response.json());
}

export const TaskRunViewSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  status: z.enum(["pending", "running", "done", "failed"]),
  origin: z.enum(["manual", "schedule", "workflow"]),
  attempt: z.number(),
  runId: z.uuid().nullable(),
  runUrl: z.string().nullable(),
  output: TaskOutputValueSchema.nullable(),
  model: z.string().nullable(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  createdAt: z.string(),
});
export type TaskRunView = z.infer<typeof TaskRunViewSchema>;

export const TaskViewSchema = z.object({
  id: z.uuid(),
  agentId: z.uuid(),
  spec: TaskSpecSchema,
  nextRunAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  runs: z.array(TaskRunViewSchema).default([]),
});
export type TaskView = z.infer<typeof TaskViewSchema>;

export function listTasks(agentId: string): Promise<TaskView[]> {
  return call(z.object({ data: z.array(TaskViewSchema) }), `/api/agents/${agentId}/tasks`).then(
    (body) => body.data,
  );
}

export function saveTask(agentId: string, spec: TaskSpec, taskId?: string): Promise<unknown> {
  return call(
    z.unknown(),
    taskId === undefined
      ? `/api/agents/${agentId}/tasks`
      : `/api/agents/${agentId}/tasks/${taskId}`,
    { method: taskId === undefined ? "POST" : "PUT", body: JSON.stringify(spec) },
  );
}

export function archiveTask(agentId: string, taskId: string): Promise<unknown> {
  return call(z.unknown(), `/api/agents/${agentId}/tasks/${taskId}`, { method: "DELETE" });
}

export function runTaskNow(agentId: string, taskId: string): Promise<TaskRunView> {
  return call(TaskRunViewSchema, `/api/agents/${agentId}/tasks/${taskId}/runs`, {
    method: "POST",
    body: "{}",
  });
}

export const WorkflowViewSchema = z.object({
  id: z.uuid(),
  agentId: z.uuid(),
  name: z.string(),
  enabled: z.boolean(),
  version: z.number(),
  graph: FlowGraphSchema,
  triggerKind: z.string(),
  secretHints: SecretHintsSchema,
  entry: z.object({
    enabled: z.boolean(),
    tokenPrefix: z.string().nullable(),
    kind: z.enum(["form", "webhook"]).nullable(),
  }),
  nextRunAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  webUrl: z.string(),
});
export type WorkflowView = z.infer<typeof WorkflowViewSchema>;

export function listAgentWorkflows(agentId: string): Promise<WorkflowView[]> {
  return call(
    z.object({ data: z.array(WorkflowViewSchema) }),
    `/api/agents/${agentId}/workflows`,
  ).then((body) => body.data);
}

export function createWorkflow(agentId: string, draft: WorkflowDraft): Promise<WorkflowView> {
  return call(WorkflowViewSchema, `/api/agents/${agentId}/workflows`, {
    method: "POST",
    body: JSON.stringify({ draft, secrets: {} }),
  });
}

export function saveWorkflow(
  workflowId: string,
  draft: WorkflowDraft,
  secrets: SecretInput,
  version: number,
): Promise<WorkflowView> {
  return call(WorkflowViewSchema, `/api/workflows/${workflowId}`, {
    method: "PUT",
    body: JSON.stringify({ draft, secrets, version }),
  });
}

export function archiveWorkflow(workflowId: string): Promise<unknown> {
  return call(z.unknown(), `/api/workflows/${workflowId}`, { method: "DELETE" });
}

export function rotateEntry(
  workflowId: string,
): Promise<{ url: string | null; tokenPrefix: string }> {
  return call(
    z.object({ url: z.string().nullable(), tokenPrefix: z.string() }),
    `/api/workflows/${workflowId}/entry`,
    { method: "POST", body: "{}" },
  );
}

export function runWorkflow(
  workflowId: string,
  input: Record<string, unknown>,
): Promise<{ runId: string }> {
  return call(z.object({ runId: z.uuid() }), `/api/workflows/${workflowId}/runs`, {
    method: "POST",
    body: JSON.stringify({ input }),
  });
}

export const WorkflowRunViewSchema = z.object({
  id: z.uuid(),
  workflowId: z.uuid(),
  status: z.enum(["queued", "running", "waiting", "succeeded", "failed", "cancelled"]),
  triggerKind: z.string(),
  error: z.string().nullable(),
  wakeAt: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type WorkflowRunView = z.infer<typeof WorkflowRunViewSchema>;

export const WorkflowEventViewSchema = z.object({
  seq: z.number(),
  type: z.string(),
  nodeId: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()),
  at: z.string(),
});
export type WorkflowEventView = z.infer<typeof WorkflowEventViewSchema>;

export type WorkflowRunFilter = "active" | "succeeded" | "failed" | "cancelled";

export interface WorkflowRunPage {
  runs: WorkflowRunView[];
  nextCursor: string | null;
}

export function listWorkflowRunPage(
  workflowId: string,
  query: { status?: WorkflowRunFilter | undefined; before?: string | undefined } = {},
): Promise<WorkflowRunPage> {
  const params = new URLSearchParams();
  if (query.status !== undefined) params.set("status", query.status);
  if (query.before !== undefined) params.set("before", query.before);
  const search = params.toString();
  return call(
    z.object({ data: z.array(WorkflowRunViewSchema), nextCursor: z.string().nullable() }),
    `/api/workflows/${workflowId}/runs${search === "" ? "" : `?${search}`}`,
  ).then((body) => ({ runs: body.data, nextCursor: body.nextCursor }));
}

export function listWorkflowRuns(workflowId: string): Promise<WorkflowRunView[]> {
  return listWorkflowRunPage(workflowId).then((page) => page.runs);
}

export function cancelWorkflowRun(workflowId: string, runId: string): Promise<WorkflowRunView> {
  return call(WorkflowRunViewSchema, `/api/workflows/${workflowId}/runs/${runId}/cancel`, {
    method: "POST",
    body: "{}",
  });
}

export function rerunWorkflowRun(workflowId: string, runId: string): Promise<{ runId: string }> {
  return call(z.object({ runId: z.uuid() }), `/api/workflows/${workflowId}/runs/${runId}/rerun`, {
    method: "POST",
    body: "{}",
  });
}

export function readWorkflowRun(
  workflowId: string,
  runId: string,
): Promise<WorkflowRunView & { events: WorkflowEventView[] }> {
  return call(
    WorkflowRunViewSchema.extend({ events: z.array(WorkflowEventViewSchema) }),
    `/api/workflows/${workflowId}/runs/${runId}`,
  );
}
