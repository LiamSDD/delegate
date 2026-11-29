import {
  FlowLimitError,
  FlowVersionConflictError,
  getWorkflowRun,
  isWellFormedWorkflowEntryToken,
  listWorkflowRuns,
  readWorkflowEvents,
  resolveWorkflowEntry,
} from "@delegate/db/agent-flows";
import { z } from "zod";

import { isFlowsEnabled } from "@/flags";
import {
  type FormField,
  SecretInputSchema,
  type TriggerConfig,
  triggerOf,
  WorkflowDraftSchema,
} from "@/lib/flows/graph";
import { TaskSpecSchema } from "@/lib/flows/task";

import {
  type ApiDeps,
  apiError,
  clientIp,
  isSameOrigin,
  NO_STORE,
  readCookie,
  readJson,
  retryAfterSeconds,
  unauthorized,
} from "../api";
import { readAgent } from "../agents/api";
import { authenticateBearer, hasBearer } from "../api-tokens";
import type { AppDatabase } from "../db";
import type { SecretBox } from "../secrets";
import { siteOrigin } from "../origin";
import {
  createRateLimiter,
  type GuestSession,
  readGuest,
  type RateLimiter,
  SESSION_COOKIE,
} from "../session";
import { type FlowDeps, flowDeps } from "./deps";
import { cancelActiveWorkflowRuns, cancelWorkflowRun } from "./engine";
import { verifyInboundSignature } from "./signature";
import {
  archiveTask,
  createTask,
  listTasks,
  readTask,
  runTask,
  type AgentTask,
  type TaskRun,
  taskHistory,
  updateTask,
} from "./tasks";
import { startWorkflowRun } from "./triggers";
import {
  archiveWorkflow,
  createWorkflow,
  listWorkflows,
  openSigningSecret,
  readWorkflow,
  readWorkflowRow,
  rotateEntryToken,
  updateWorkflow,
  type Workflow,
  WorkflowInputError,
  workflowOf,
} from "./workflows";

export const FLOW_BODY_MAX_BYTES = 256 * 1024;
export const ENTRY_BODY_MAX_BYTES = 48 * 1024;
export const ENTRY_HITS_PER_ADDRESS_PER_MINUTE = 30;
const HISTORY_PER_TASK = 20;

export interface FlowApiDeps {
  api: ApiDeps;
  flows?: FlowDeps;
  env?: Record<string, string | undefined>;
  entryLimiter?: RateLimiter;
}

class FlowApiError extends Error {
  override readonly name = "FlowApiError";
  constructor(
    readonly status: number,
    readonly code:
      | "not_found"
      | "invalid_request"
      | "version_conflict"
      | "agent_limit"
      | "rate_limited"
      | "run_finished"
      | "forbidden",
    message: string,
    readonly issues?: string[],
  ) {
    super(message);
  }
}

function notFound(what = "agent"): FlowApiError {
  return new FlowApiError(404, "not_found", `No ${what} with that id is visible here.`);
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map(
    (issue) => `${issue.path.map(String).join(".") || "body"}: ${issue.message}`,
  );
}

function parsed<T extends z.ZodType>(schema: T, value: unknown, what: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new FlowApiError(
    400,
    "invalid_request",
    `The ${what} is not valid.`,
    issuesOf(result.error),
  );
}

interface Caller {
  app: AppDatabase;
  session: GuestSession;
  flows: FlowDeps;
  origin: string;
}

const entryHolder = globalThis as typeof globalThis & { __delegateFlowEntryLimiter?: RateLimiter };

function entryLimiter(deps: FlowApiDeps): RateLimiter {
  if (deps.entryLimiter !== undefined) return deps.entryLimiter;
  entryHolder.__delegateFlowEntryLimiter ??= createRateLimiter({
    limit: ENTRY_HITS_PER_ADDRESS_PER_MINUTE,
    windowMs: 60_000,
  });
  return entryHolder.__delegateFlowEntryLimiter;
}

function flowsOf(deps: FlowApiDeps): FlowDeps {
  return deps.flows ?? flowDeps(deps.api, deps.env);
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: NO_STORE });
}

function failure(error: FlowApiError): Response {
  return apiError(error.status, error.code, error.message, {
    ...(error.issues === undefined ? {} : { issues: error.issues }),
  });
}

async function guarded(
  request: Request,
  deps: FlowApiDeps,
  mode: "read" | "write",
  work: (caller: Caller) => Promise<Response>,
): Promise<Response> {
  if (!isFlowsEnabled(deps.env ?? process.env)) return failure(notFound("workflow"));
  let caller: Caller;
  try {
    const app = await deps.api.app();
    let session: GuestSession | null;
    if (hasBearer(request)) {
      session = await authenticateBearer(app, request);
      if (session === null) return unauthorized();
    } else {
      if (mode === "write" && !isSameOrigin(request))
        return apiError(403, "forbidden_origin", "Cross-origin requests cannot change workflows.");
      session = await readGuest(app, readCookie(request, SESSION_COOKIE), deps.api.secret());
    }
    if (session === null) return failure(notFound());
    caller = { app, session, flows: flowsOf(deps), origin: siteOrigin(request) };
  } catch (error) {
    console.error("flows request failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The request failed on the server.");
  }
  try {
    return await work(caller);
  } catch (error) {
    if (error instanceof FlowApiError) return failure(error);
    if (error instanceof WorkflowInputError)
      return apiError(400, "invalid_request", error.message, { issues: error.issues });
    if (error instanceof FlowLimitError)
      return apiError(
        409,
        "agent_limit",
        `An agent can have at most ${String(error.limit)} ${error.what}.`,
      );
    if (error instanceof FlowVersionConflictError)
      return apiError(
        409,
        "version_conflict",
        `Someone saved this workflow since you opened it (now version ${String(error.currentVersion)}). Reload and reapply your edit.`,
      );
    console.error("flows request failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The request failed on the server.");
  }
}

async function body(request: Request, maxBytes = FLOW_BODY_MAX_BYTES): Promise<unknown> {
  const read = await readJson(request, maxBytes);
  if (read instanceof Response) {
    const envelope = z.object({ error: z.object({ message: z.string() }) }).safeParse(
      await read
        .clone()
        .json()
        .catch(() => null),
    );
    throw new FlowApiError(
      400,
      "invalid_request",
      envelope.success ? envelope.data.error.message : "The request body is not valid.",
    );
  }
  return read.value;
}

async function ownAgent(caller: Caller, agentId: string) {
  return readAgent(caller.app, caller.session, agentId).catch(() => {
    throw notFound();
  });
}

function taskResource(task: AgentTask) {
  return {
    id: task.id,
    agentId: task.agentId,
    spec: task.spec,
    nextRunAt: task.nextRunAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

export function taskRunResource(run: TaskRun, origin: string) {
  return {
    id: run.id,
    taskId: run.taskId,
    status: run.status,
    origin: run.origin,
    attempt: run.attempt,
    runId: run.runId,
    runUrl: run.runId === null ? null : `${origin}/runs/${run.runId}`,
    output: run.output,
    model: run.model,
    error: run.error,
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
    durationMs: run.durationMs,
    createdAt: run.createdAt.toISOString(),
  };
}

export function workflowResource(workflow: Workflow, origin: string) {
  return {
    id: workflow.id,
    agentId: workflow.agentId,
    name: workflow.name,
    enabled: workflow.enabled,
    version: workflow.version,
    graph: workflow.graph,
    triggerKind: workflow.trigger.kind,
    secretHints: workflow.secretHints,
    entry: {
      enabled: workflow.entryTokenPrefix !== null,
      tokenPrefix: workflow.entryTokenPrefix,
      kind:
        workflow.trigger.kind === "form"
          ? "form"
          : workflow.trigger.kind === "webhook"
            ? "webhook"
            : null,
    },
    nextRunAt: workflow.nextRunAt?.toISOString() ?? null,
    createdAt: workflow.createdAt.toISOString(),
    updatedAt: workflow.updatedAt.toISOString(),
    webUrl: `${origin}/agents/${workflow.agentId}/workflows/${workflow.id}`,
  };
}

export function handleListTasks(request: Request, agentId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "read", async (caller) => {
    await ownAgent(caller, agentId);
    const tasks = await listTasks(caller.app, caller.session, agentId);
    const runs = await taskHistory(
      caller.app,
      caller.session,
      tasks.map((task) => task.id),
      HISTORY_PER_TASK,
      caller.flows,
    );
    return json({
      data: tasks.map((task) => ({
        ...taskResource(task),
        runs: runs
          .filter((run) => run.taskId === task.id)
          .map((run) => taskRunResource(run, caller.origin)),
      })),
    });
  });
}

export function handleCreateTask(request: Request, agentId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    await ownAgent(caller, agentId);
    const spec = parsed(TaskSpecSchema, await body(request), "task");
    const task = await createTask(caller.app, caller.session, agentId, spec, caller.flows);
    return json({ ...taskResource(task), runs: [] }, 201);
  });
}

async function ownTask(caller: Caller, agentId: string, taskId: string): Promise<AgentTask> {
  const task = await readTask(caller.app, caller.session, taskId);
  if (task?.agentId !== agentId) throw notFound("task");
  return task;
}

export function handleUpdateTask(
  request: Request,
  agentId: string,
  taskId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "write", async (caller) => {
    await ownTask(caller, agentId, taskId);
    const spec = parsed(TaskSpecSchema, await body(request), "task");
    const task = await updateTask(caller.app, caller.session, taskId, spec, caller.flows);
    if (task === null) throw notFound("task");
    return json(taskResource(task));
  });
}

export function handleArchiveTask(
  request: Request,
  agentId: string,
  taskId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "write", async (caller) => {
    await ownTask(caller, agentId, taskId);
    if (!(await archiveTask(caller.app, caller.session, taskId))) throw notFound("task");
    return new Response(null, { status: 204, headers: NO_STORE });
  });
}

export function handleRunTask(
  request: Request,
  agentId: string,
  taskId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "write", async (caller) => {
    const task = await ownTask(caller, agentId, taskId);
    const run = await runTask(caller.app, caller.session, task, "manual", caller.flows);
    return json(taskRunResource(run, caller.origin), 201);
  });
}

export function handleTaskRuns(
  request: Request,
  agentId: string,
  taskId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "read", async (caller) => {
    await ownTask(caller, agentId, taskId);
    const runs = await taskHistory(caller.app, caller.session, [taskId], 50, caller.flows);
    return json({ data: runs.map((run) => taskRunResource(run, caller.origin)) });
  });
}

const SaveWorkflowSchema = z.strictObject({
  draft: z.unknown(),
  secrets: SecretInputSchema.default({}),
  version: z.int().positive().optional(),
});

export function handleListAgentWorkflows(request: Request, agentId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "read", async (caller) => {
    await ownAgent(caller, agentId);
    const workflows = await listWorkflows(caller.app, caller.session, { agentId });
    return json({ data: workflows.map((workflow) => workflowResource(workflow, caller.origin)) });
  });
}

export function handleListWorkspaceWorkflows(request: Request, deps: FlowApiDeps) {
  return guarded(request, deps, "read", async (caller) => {
    const workflows = await listWorkflows(caller.app, caller.session);
    return json({ data: workflows.map((workflow) => workflowResource(workflow, caller.origin)) });
  });
}

export function handleCreateWorkflow(request: Request, agentId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    await ownAgent(caller, agentId);
    const save = parsed(SaveWorkflowSchema, await body(request), "request");
    const draft = parsed(WorkflowDraftSchema, save.draft, "workflow");
    const workflow = await createWorkflow(
      caller.app,
      caller.session,
      agentId,
      draft,
      save.secrets,
      caller.flows,
    );
    return json(workflowResource(workflow, caller.origin), 201);
  });
}

async function ownWorkflow(caller: Caller, workflowId: string): Promise<Workflow> {
  const workflow = await readWorkflow(caller.app, caller.session, workflowId);
  if (workflow === null) throw notFound("workflow");
  return workflow;
}

export function handleGetWorkflow(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "read", async (caller) =>
    json(workflowResource(await ownWorkflow(caller, workflowId), caller.origin)),
  );
}

export function handleUpdateWorkflow(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    const current = await ownWorkflow(caller, workflowId);
    const save = parsed(SaveWorkflowSchema, await body(request), "request");
    const draft = parsed(WorkflowDraftSchema, save.draft, "workflow");
    const workflow = await updateWorkflow(
      caller.app,
      caller.session,
      workflowId,
      save.version ?? current.version,
      draft,
      save.secrets,
      caller.flows,
    );
    if (workflow === null) throw notFound("workflow");
    if (current.enabled && !workflow.enabled)
      await cancelActiveWorkflowRuns(
        caller.app,
        caller.session,
        workflowId,
        caller.flows,
        "disabled",
      );
    return json(workflowResource(workflow, caller.origin));
  });
}

export function handleArchiveWorkflow(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    await ownWorkflow(caller, workflowId);
    if (!(await archiveWorkflow(caller.app, caller.session, workflowId)))
      throw notFound("workflow");
    await cancelActiveWorkflowRuns(
      caller.app,
      caller.session,
      workflowId,
      caller.flows,
      "archived",
    );
    return new Response(null, { status: 204, headers: NO_STORE });
  });
}

function entryUrl(origin: string, kind: TriggerConfig["kind"], token: string): string | null {
  if (kind === "webhook") return `${origin}/api/hooks/workflows/${token}`;
  if (kind === "form") return `${origin}/forms/${token}`;
  return null;
}

export function handleRotateEntry(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    const workflow = await ownWorkflow(caller, workflowId);
    if (workflow.trigger.kind !== "webhook" && workflow.trigger.kind !== "form")
      throw new FlowApiError(
        400,
        "invalid_request",
        "Only webhook and form triggers have a public address.",
      );
    const token = await rotateEntryToken(caller.app, caller.session, workflowId);
    if (token === null) throw notFound("workflow");
    return json(
      {
        url: entryUrl(caller.origin, workflow.trigger.kind, token),
        tokenPrefix: token.slice(0, 14),
      },
      201,
    );
  });
}

const ManualRunSchema = z.strictObject({ input: z.record(z.string(), z.unknown()).default({}) });

export function handleManualRun(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "write", async (caller) => {
    const workflow = await ownWorkflow(caller, workflowId);
    const input = parsed(ManualRunSchema, await body(request, ENTRY_BODY_MAX_BYTES), "run");
    const started = await startWorkflowRun(
      caller.app,
      caller.session,
      workflow,
      { body: input.input, manual: true },
      caller.flows,
      { allowDisabled: true },
    );
    if (!started.ok) throw new FlowApiError(429, "rate_limited", started.message);
    return json({ runId: started.runId }, 201);
  });
}

function runResource(run: NonNullable<Awaited<ReturnType<typeof getWorkflowRun>>>) {
  return {
    id: run.id,
    workflowId: run.workflowId,
    status: run.status,
    triggerKind: run.triggerKind,
    error: run.error,
    wakeAt: run.wakeAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

export const WORKFLOW_RUN_PAGE = 20;

const RUN_STATUS_FILTERS = {
  active: ["queued", "running", "waiting"],
  succeeded: ["succeeded"],
  failed: ["failed"],
  cancelled: ["cancelled"],
} as const;

const RunListQuerySchema = z.object({
  status: z.enum(["active", "succeeded", "failed", "cancelled"]).optional().catch(undefined),
  before: z
    .string()
    .regex(/^[^_]{1,40}_[0-9a-f-]{36}$/)
    .optional()
    .catch(undefined),
});

function runCursorOf(run: { createdAt: Date; id: string }): string {
  return `${run.createdAt.toISOString()}_${run.id}`;
}

function cursorOf(value: string | undefined): { createdAt: Date; id: string } | undefined {
  if (value === undefined) return undefined;
  const [at, id] = value.split("_");
  const parsed = z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() }).safeParse({
    at,
    id,
  });
  return parsed.success ? { createdAt: new Date(parsed.data.at), id: parsed.data.id } : undefined;
}

export function handleListWorkflowRuns(request: Request, workflowId: string, deps: FlowApiDeps) {
  return guarded(request, deps, "read", async (caller) => {
    await ownWorkflow(caller, workflowId);
    const params = new URL(request.url).searchParams;
    const query = RunListQuerySchema.parse({
      status: params.get("status") ?? undefined,
      before: params.get("before") ?? undefined,
    });
    const before = cursorOf(query.before);
    const rows = await listWorkflowRuns(
      caller.app.db,
      caller.session,
      workflowId,
      WORKFLOW_RUN_PAGE + 1,
      {
        ...(query.status === undefined ? {} : { statuses: RUN_STATUS_FILTERS[query.status] }),
        ...(before === undefined ? {} : { before }),
      },
    );
    const page = rows.slice(0, WORKFLOW_RUN_PAGE);
    const last = page.at(-1);
    return json({
      data: page.map(runResource),
      nextCursor: rows.length > WORKFLOW_RUN_PAGE && last !== undefined ? runCursorOf(last) : null,
    });
  });
}

export function handleCancelWorkflowRun(
  request: Request,
  workflowId: string,
  runId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "write", async (caller) => {
    await ownWorkflow(caller, workflowId);
    const run = await getWorkflowRun(caller.app.db, caller.session, runId);
    if (run?.workflowId !== workflowId) throw notFound("run");
    const outcome = await cancelWorkflowRun(
      caller.app,
      caller.session,
      runId,
      caller.flows,
      "user",
    );
    if (outcome === "missing") throw notFound("run");
    if (outcome === "finished")
      throw new FlowApiError(409, "run_finished", "This run has already finished.");
    const updated = await getWorkflowRun(caller.app.db, caller.session, runId);
    if (updated === null) throw notFound("run");
    return json(runResource(updated));
  });
}

const RERUN_DROPPED_KEYS = new Set(["kind", "rerunOf"]);

export function handleRerunWorkflowRun(
  request: Request,
  workflowId: string,
  runId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "write", async (caller) => {
    const workflow = await ownWorkflow(caller, workflowId);
    const run = await getWorkflowRun(caller.app.db, caller.session, runId);
    if (run?.workflowId !== workflowId) throw notFound("run");
    const payload = Object.fromEntries(
      Object.entries(run.triggerPayload).filter(([key]) => !RERUN_DROPPED_KEYS.has(key)),
    );
    const started = await startWorkflowRun(
      caller.app,
      caller.session,
      workflow,
      { ...payload, rerunOf: run.id },
      caller.flows,
      { allowDisabled: true },
    );
    if (!started.ok) throw new FlowApiError(429, "rate_limited", started.message);
    return json({ runId: started.runId }, 201);
  });
}

export function handleWorkflowRun(
  request: Request,
  workflowId: string,
  runId: string,
  deps: FlowApiDeps,
) {
  return guarded(request, deps, "read", async (caller) => {
    await ownWorkflow(caller, workflowId);
    const run = await getWorkflowRun(caller.app.db, caller.session, runId);
    if (run?.workflowId !== workflowId) throw notFound("run");
    const events = await readWorkflowEvents(caller.app.db, caller.session, runId);
    return json({
      ...runResource(run),
      events: events.map((event) => ({
        seq: event.seq,
        type: event.type,
        nodeId: event.nodeId,
        payload: event.payload,
        at: event.at.toISOString(),
      })),
    });
  });
}

function entryNotFound(): Response {
  return apiError(404, "not_found", "No workflow accepts requests at this address.");
}

interface EntryTarget {
  app: AppDatabase;
  session: GuestSession;
  workflow: Workflow;
  signingSecret: () => string | null;
}

export async function resolveEntry(
  app: AppDatabase,
  token: string,
  box: () => SecretBox | null = () => null,
): Promise<EntryTarget | null> {
  if (!isWellFormedWorkflowEntryToken(token)) return null;
  const identity = await resolveWorkflowEntry(app.db, token);
  if (identity === null) return null;
  const session = { userId: identity.userId, workspaceId: identity.workspaceId };
  const row = await readWorkflowRow(app, session, identity.workflowId);
  const workflow = row === null ? null : workflowOf(row);
  if (row === null || workflow?.enabled !== true) return null;
  return {
    app,
    session,
    workflow,
    signingSecret: () => openSigningSecret(row, triggerOf(workflow.graph).id, box()),
  };
}

async function entryRequest(
  request: Request,
  token: string,
  deps: FlowApiDeps,
  kind: "webhook" | "form",
  payload: (request: Request, target: EntryTarget) => Promise<Record<string, unknown> | Response>,
): Promise<Response> {
  if (!isFlowsEnabled(deps.env ?? process.env)) return entryNotFound();
  const hit = entryLimiter(deps).take(clientIp(request));
  if (!hit.ok)
    return apiError(
      429,
      "rate_limited",
      "Too many requests from this address; try again in a minute.",
      {
        headers: { "Retry-After": retryAfterSeconds(hit.retryAfterMs) },
      },
    );
  try {
    const app = await deps.api.app();
    const target = await resolveEntry(app, token, () => flowsOf(deps).secrets());
    if (target?.workflow.trigger.kind !== kind) return entryNotFound();
    const data = await payload(request, target);
    if (data instanceof Response) return data;
    const started = await startWorkflowRun(
      target.app,
      target.session,
      target.workflow,
      data,
      flowsOf(deps),
    );
    if (!started.ok)
      return apiError(429, "rate_limited", started.message, { headers: { "Retry-After": "60" } });
    return json({ accepted: true, runId: started.runId }, 202);
  } catch (error) {
    console.error("workflow entry failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The workflow could not be started.");
  }
}

async function cappedText(request: Request): Promise<string | Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > ENTRY_BODY_MAX_BYTES)
    return apiError(413, "payload_too_large", "The request body is larger than 48 KB.");
  return text;
}

export function handleWorkflowHook(
  request: Request,
  token: string,
  deps: FlowApiDeps,
): Promise<Response> {
  return entryRequest(request, token, deps, "webhook", async (_request, target) => {
    const text = await cappedText(request);
    if (text instanceof Response) return text;
    if (target.workflow.trigger.kind === "webhook") {
      const scheme = target.workflow.trigger.verify ?? "none";
      const check = verifyInboundSignature({
        scheme,
        secret: scheme === "none" ? null : target.signingSecret(),
        body: text,
        headers: request.headers,
        nowSeconds: Math.floor((deps.api.now?.() ?? new Date()).getTime() / 1000),
      });
      if (!check.ok) return apiError(401, "unauthorized", check.reason);
    }
    const type = (request.headers.get("content-type") ?? "").toLowerCase();
    let parsedBody: unknown = text;
    if (type.startsWith("application/json") && text.trim() !== "") {
      try {
        parsedBody = JSON.parse(text) as unknown;
      } catch {
        return apiError(400, "invalid_json", "The request body is not valid JSON.");
      }
    }
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    return { body: parsedBody, query, receivedAt: new Date().toISOString() };
  });
}

function fieldSchema(field: FormField): z.ZodType<string | number | null> {
  const base =
    field.type === "email"
      ? z.email().max(254)
      : field.type === "number"
        ? z.coerce.number()
        : z
            .string()
            .trim()
            .max(field.type === "textarea" ? 5000 : 500);
  if (field.required) return field.type === "number" ? base : (base as z.ZodString).min(1);
  return z
    .union([z.literal("").transform(() => null), base])
    .nullable()
    .default(null);
}

export function formSchema(fields: readonly FormField[]) {
  return z.object(Object.fromEntries(fields.map((field) => [field.name, fieldSchema(field)])));
}

export function handleFormSubmit(
  request: Request,
  token: string,
  deps: FlowApiDeps,
): Promise<Response> {
  return entryRequest(request, token, deps, "form", async (incoming, { workflow }) => {
    if (workflow.trigger.kind !== "form") return entryNotFound();
    const type = (incoming.headers.get("content-type") ?? "").toLowerCase();
    let raw: Record<string, unknown>;
    if (type.startsWith("application/json")) {
      const text = await cappedText(incoming);
      if (text instanceof Response) return text;
      let decoded: unknown;
      try {
        decoded = JSON.parse(text === "" ? "{}" : text);
      } catch {
        return apiError(400, "invalid_json", "The request body is not valid JSON.");
      }
      const value = z.record(z.string(), z.unknown()).safeParse(decoded);
      if (!value.success)
        return apiError(400, "invalid_request", "Send the form fields as a JSON object.");
      raw = value.data;
    } else {
      const form = await incoming.formData();
      raw = Object.fromEntries(
        [...form.entries()].map(([key, value]) => [key, typeof value === "string" ? value : ""]),
      );
    }
    const result = formSchema(workflow.trigger.fields).safeParse(raw);
    if (!result.success)
      return apiError(400, "invalid_request", "Some fields need another look.", {
        issues: issuesOf(result.error),
      });
    return { body: result.data, submittedAt: new Date().toISOString() };
  });
}
