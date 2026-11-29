import { randomUUID } from "node:crypto";

import { BackendError, type DelegateBackend } from "@delegate/mcp-server";
import {
  A2A_ERRORS,
  A2A_VERSION_HEADER,
  type A2aRequest,
  type A2aTask,
  type A2aVersion,
  agentCardFor,
  artifactUpdatesOf,
  CreatePushConfigParamsSchema,
  INTERRUPTED_TASK_STATES,
  isRpcError,
  isTerminalState,
  isUserRole,
  ListTasksParamsSchema,
  messageContent,
  type MessageContent,
  parseA2aRequest,
  platformCard,
  PushConfigRefParamsSchema,
  resolveA2aVersion,
  type RpcErrorBody,
  rpcError,
  type RpcId,
  rpcResult,
  SendMessageParamsSchema,
  statusUpdateOf,
  type StreamResponse,
  TaskIdParamsSchema,
  taskFromRun,
  type TaskState,
  toLegacyEvent,
  toLegacyTask,
} from "@delegate/interop/a2a";
import { MISSIONS } from "@delegate/runtime";
import {
  MISSION_INPUT_RULES,
  type MissionId,
  RUN_INPUT_FIELDS,
  type RunView,
} from "@delegate/sdk/contract";
import { z } from "zod";

import { isInteropEnabled } from "@/flags";
import { AGENT_MISSION_ID, AUTOPILOT_MISSION, RUNNABLE_MISSION_IDS } from "@/lib/m2-contract";

import { AgentApiError, agentsEnabled, type InteropSwitch, readAgent } from "../agents/api";
import { type ApiDeps, clientIp, CreateRunRequestSchema, startRunForSession } from "../api";
import { authenticateBearer, type TokenSession } from "../api-tokens";
import type { AppDatabase } from "../db";
import { hasScope, inProcessBackend, mcpRequestLimiter, scopedBackend } from "../mcp-endpoint";
import { A2A_RESOURCE_PATH } from "../oauth/metadata";
import { siteOrigin } from "../origin";
import { getRunRecord } from "../runs";
import type { RateLimiter } from "../session";
import { webhookRuntime } from "../webhooks/runtime";
import {
  checkPushUrl,
  createPushConfig,
  deletePushConfig,
  listPushConfigs,
  PushConfigError,
  type PushScope,
} from "./push";

export const A2A_MAX_BODY_BYTES = 256 * 1024;
export const A2A_POLL_MS = 1_000;
export const A2A_BLOCKING_WAIT_MS = 25_000;
export const A2A_STREAM_MAX_MS = 50_000;
export const A2A_BUSY_MESSAGE = "Busy right now, try again in a minute.";
export const A2A_MISSION_IDS = [...RUNNABLE_MISSION_IDS, AUTOPILOT_MISSION] as const;
export type A2aMissionId = (typeof A2A_MISSION_IDS)[number];

const AUTOPILOT_DESCRIPTION =
  "Hand Delegate a goal and let it carry the work through: a goal brief first, then the top actions as child runs, each with its own approvals.";
const SERVER_ERROR = -32_000;
const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/;

export interface A2aDeps {
  api: ApiDeps;
  interop: InteropSwitch;
  limiter?: RateLimiter;
  pollMs?: number;
  blockingWaitMs?: number;
  streamMaxMs?: number;
}

export type A2aTarget = { kind: "agent"; ref: string } | { kind: "mission"; missionId: string };

type Resolved =
  { kind: "agent"; agentId: string; slug: string } | { kind: "mission"; missionId: A2aMissionId };

interface Ctx {
  app: AppDatabase;
  session: TokenSession;
  backend: DelegateBackend;
  target: Resolved;
  origin: string;
  version: A2aVersion;
  id: RpcId;
  ip: string;
  deps: A2aDeps;
}

const JSON_HEADERS = { "Cache-Control": "no-store" } as const;

function a2aOn(interop: InteropSwitch): boolean {
  return isInteropEnabled("a2a", interop.env, interop.flags);
}

function httpError(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json(rpcError(null, A2A_ERRORS.invalidRequest, message), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

function reply(body: unknown): Response {
  return Response.json(body, { headers: JSON_HEADERS });
}

function isMission(id: string): id is A2aMissionId {
  const known: readonly string[] = A2A_MISSION_IDS;
  return known.includes(id);
}

export function a2aMissions(): { id: string; title: string; description: string }[] {
  return A2A_MISSION_IDS.map((id) =>
    id === AUTOPILOT_MISSION
      ? { id, title: MISSION_INPUT_RULES.autopilot.title, description: AUTOPILOT_DESCRIPTION }
      : { id, title: MISSIONS[id].title, description: MISSIONS[id].description },
  );
}

function pushAvailable(): boolean {
  return webhookRuntime().box() !== null;
}

export function handlePlatformCard(request: Request, deps: Pick<A2aDeps, "interop">): Response {
  if (!a2aOn(deps.interop)) return httpError(404, "A2A is not available on this deployment.");
  const card = platformCard(a2aMissions(), siteOrigin(request), {
    pushNotifications: pushAvailable(),
  });
  return Response.json(card, {
    headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
  });
}

async function authenticated(
  request: Request,
  deps: A2aDeps,
): Promise<{ app: AppDatabase; session: TokenSession; origin: string } | Response> {
  const app = await deps.api.app();
  const origin = siteOrigin(request);
  const session = await authenticateBearer(app, request, {
    audience: `${origin}${A2A_RESOURCE_PATH}`,
  });
  if (session === null)
    return httpError(
      401,
      "Missing or invalid token. Send a Delegate API token or an OAuth access token as 'Authorization: Bearer <token>'.",
      { "WWW-Authenticate": 'Bearer realm="delegate"' },
    );
  return { app, session, origin };
}

export function acceptsA2a(spec: { triggers: readonly { kind: string }[] }): boolean {
  return spec.triggers.some((trigger) => trigger.kind === "a2a");
}

export async function handleAgentCard(
  request: Request,
  ref: string,
  deps: A2aDeps,
): Promise<Response> {
  if (!a2aOn(deps.interop) || !agentsEnabled(deps.interop))
    return httpError(404, "A2A agents are not available on this deployment.");
  const auth = await authenticated(request, deps);
  if (auth instanceof Response) return auth;
  try {
    const agent = await readAgent(auth.app, auth.session, ref.slice(0, 64));
    if (!acceptsA2a(agent.spec))
      return httpError(404, "No agent with that id is visible to this token.");
    const card = agentCardFor(
      { id: agent.id, slug: agent.slug, description: agent.spec.description, spec: agent.spec },
      auth.origin,
      { pushNotifications: pushAvailable() },
    );
    return Response.json(card, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AgentApiError)
      return httpError(404, "No agent with that id is visible to this token.");
    throw error;
  }
}

async function readBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > A2A_MAX_BODY_BYTES) return Symbol.for("too-large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > A2A_MAX_BODY_BYTES)
    return Symbol.for("too-large");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return Symbol.for("invalid");
  }
}

async function resolveTarget(
  target: A2aTarget,
  app: AppDatabase,
  session: TokenSession,
  interop: InteropSwitch,
): Promise<Resolved | null> {
  if (target.kind === "mission")
    return isMission(target.missionId) ? { kind: "mission", missionId: target.missionId } : null;
  if (!agentsEnabled(interop)) return null;
  try {
    const agent = await readAgent(app, session, target.ref.slice(0, 64));
    return agent.status === "active" && acceptsA2a(agent.spec)
      ? { kind: "agent", agentId: agent.id, slug: agent.slug }
      : null;
  } catch (error) {
    if (error instanceof AgentApiError) return null;
    throw error;
  }
}

export async function handleA2aRequest(
  request: Request,
  target: A2aTarget,
  deps: A2aDeps,
): Promise<Response> {
  if (!a2aOn(deps.interop)) return httpError(404, "A2A is not available on this deployment.");
  if (request.method !== "POST")
    return httpError(405, "Send JSON-RPC requests with POST.", { Allow: "POST" });
  const auth = await authenticated(request, deps);
  if (auth instanceof Response) return auth;
  const { app, session, origin } = auth;
  const quota = (deps.limiter ?? mcpRequestLimiter()).take(session.tokenId);
  if (!quota.ok)
    return httpError(429, A2A_BUSY_MESSAGE, {
      "Retry-After": String(Math.max(1, Math.ceil(quota.retryAfterMs / 1000))),
    });
  const resolved = await resolveTarget(target, app, session, deps.interop);
  if (resolved === null)
    return httpError(404, "No agent or mission at this address is visible to this token.");
  const body = await readBody(request);
  if (body === Symbol.for("too-large")) return httpError(413, "The request body is too large.");
  if (body === Symbol.for("invalid"))
    return reply(rpcError(null, A2A_ERRORS.parseError, "The body is not valid JSON."));
  const parsed = parseA2aRequest(body);
  if (isRpcError(parsed)) return reply(parsed);
  const version = resolveA2aVersion(
    request.headers.get(A2A_VERSION_HEADER) ?? new URL(request.url).searchParams.get("A2A-Version"),
    parsed.legacyName,
  );
  if (isRpcError(version)) return reply({ ...version, id: parsed.id });
  const backend = scopedBackend(
    inProcessBackend(app, session, deps.api, origin, clientIp(request), deps.interop),
    session,
  );
  const ctx: Ctx = {
    app,
    session,
    backend,
    target: resolved,
    origin,
    version,
    id: parsed.id,
    ip: clientIp(request),
    deps,
  };
  try {
    return await dispatch(ctx, parsed);
  } catch (error) {
    if (error instanceof BackendError) return reply(rpcError(ctx.id, SERVER_ERROR, error.message));
    console.error("a2a request failed", error instanceof Error ? error.name : "unknown");
    return reply(rpcError(ctx.id, A2A_ERRORS.internal, "Internal error."));
  }
}

function invalidParams(ctx: Ctx, message: string): Response {
  return reply(rpcError(ctx.id, A2A_ERRORS.invalidParams, message));
}

function taskNotFound(ctx: Ctx): Response {
  return reply(rpcError(ctx.id, A2A_ERRORS.taskNotFound, "No task with that id at this address."));
}

function present(ctx: Ctx, task: A2aTask): unknown {
  return ctx.version === "0.3" ? toLegacyTask(task) : task;
}

function taskOf(ctx: Ctx, view: RunView, contextId: string): A2aTask {
  return taskFromRun(view, { contextId, webUrl: `${ctx.origin}/runs/${view.id}` });
}

async function ownedRun(ctx: Ctx, runId: string): Promise<{ contextId: string } | null> {
  if (!z.uuid().safeParse(runId).success) return null;
  if (ctx.target.kind === "mission" && !hasScope(ctx.session, "missions:run")) return null;
  const record = await getRunRecord(ctx.app, ctx.session.userId, runId);
  if (record?.workspaceId !== ctx.session.workspaceId) return null;
  const owned =
    ctx.target.kind === "mission"
      ? record.mission === ctx.target.missionId
      : record.mission === AGENT_MISSION_ID && record.input.agentId === ctx.target.agentId;
  if (!owned) return null;
  const contextId = record.input.contextId;
  return { contextId: typeof contextId === "string" ? contextId : record.id };
}

function stateOf(view: RunView): TaskState {
  return taskFromRun(view).status.state;
}

function settled(state: TaskState): boolean {
  return isTerminalState(state) || INTERRUPTED_TASK_STATES.includes(state);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForSettled(ctx: Ctx, runId: string, waitMs: number): Promise<RunView | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const view = await ctx.backend.getRun(runId);
    if (view === null || settled(stateOf(view)) || Date.now() >= deadline) return view;
    await sleep(ctx.deps.pollMs ?? A2A_POLL_MS);
  }
}

function missionInput(
  missionId: MissionId,
  content: MessageContent,
): Record<string, string> | string {
  const rule = MISSION_INPUT_RULES[missionId];
  const fromData: Record<string, string> = {};
  for (const field of RUN_INPUT_FIELDS) {
    const value = content.data?.[field];
    if (typeof value === "string" && value.trim() !== "") fromData[field] = value.trim();
  }
  const url = fromData.url ?? URL_IN_TEXT.exec(content.text)?.[0];
  const goal = fromData.goal ?? (content.text === "" ? undefined : content.text.slice(0, 2_000));
  const candidate: Record<string, string | undefined> = { ...fromData, url, goal };
  const allowed = new Set<string>([...rule.required, ...rule.optional]);
  const input = Object.fromEntries(
    Object.entries(candidate).flatMap(([key, value]) =>
      value !== undefined && allowed.has(key) ? [[key, value]] : [],
    ),
  );
  const missing = rule.required.filter((field) => input[field] === undefined);
  if (missing.length > 0)
    return `${rule.title} needs ${missing.join(" and ")}: put ${missing.includes("url") ? "a link (https://…) in the message" : "it in the message"}, or send a data part such as {"url": "https://example.com"}.`;
  return input;
}

async function startRun(
  ctx: Ctx,
  content: MessageContent,
  contextId: string | undefined,
): Promise<{ runId: string } | string> {
  if (ctx.target.kind === "agent") {
    if (content.text === "") return "Send the message as a text part.";
    const run = ctx.backend.runAgent?.bind(ctx.backend);
    if (run === undefined) return "This token cannot talk to saved agents.";
    return run(ctx.target.slug, {
      message: content.text,
      ...(contextId === undefined ? {} : { contextId }),
    });
  }
  const input = missionInput(ctx.target.missionId, content);
  if (typeof input === "string") return input;
  if (!hasScope(ctx.session, "missions:run")) return "This token was not granted missions:run.";
  const request = CreateRunRequestSchema.safeParse({ missionId: ctx.target.missionId, input });
  if (!request.success)
    return `The mission input is not valid: ${request.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ")}`;
  if (!ctx.deps.api.ipLimiter.take(ctx.ip).ok) throw new BackendError(A2A_BUSY_MESSAGE);
  const started = await startRunForSession(ctx.app, ctx.session, request.data, ctx.deps.api, {
    autoApprovePlan: false,
  });
  if (!started.ok) {
    const body = z
      .object({ error: z.object({ message: z.string() }).optional() })
      .safeParse(await started.response.json());
    throw new BackendError(
      (body.success ? body.data.error?.message : undefined) ?? "The run could not be started.",
    );
  }
  return { runId: started.runId };
}

function pushScope(ctx: Ctx, runId: string): PushScope {
  return { runId, workspaceId: ctx.session.workspaceId, userId: ctx.session.userId };
}

function pushDeps() {
  const runtime = webhookRuntime();
  return { box: runtime.box(), resolveDns: runtime.resolveDns };
}

function pushError(ctx: Ctx, error: PushConfigError): Response {
  if (error.problem === "unavailable")
    return reply(rpcError(ctx.id, A2A_ERRORS.pushNotificationNotSupported, error.message));
  return invalidParams(ctx, error.message);
}

async function sendMessage(ctx: Ctx, params: unknown, streaming: boolean): Promise<Response> {
  const parsed = SendMessageParamsSchema.safeParse(params);
  if (!parsed.success)
    return invalidParams(ctx, "params.message must be an A2A message with parts.");
  const { message, configuration } = parsed.data;
  if (!isUserRole(message.role)) return invalidParams(ctx, "The message role must be the user's.");
  if (message.taskId !== undefined)
    return reply(
      rpcError(
        ctx.id,
        A2A_ERRORS.unsupportedOperation,
        "Each message starts a new task. Plans and approvals are decided on the run page.",
      ),
    );
  const push = configuration?.taskPushNotificationConfig ?? configuration?.pushNotificationConfig;
  if (push !== undefined) {
    try {
      await checkPushUrl(push.url, pushDeps());
    } catch (error) {
      if (error instanceof PushConfigError) return pushError(ctx, error);
      throw error;
    }
  }
  const conversation =
    ctx.target.kind === "agent" ? (message.contextId ?? randomUUID()) : undefined;
  const started = await startRun(ctx, messageContent(message), conversation);
  if (typeof started === "string") return invalidParams(ctx, started);
  const contextId = conversation ?? started.runId;
  if (push !== undefined)
    await createPushConfig(
      ctx.app,
      pushScope(ctx, started.runId),
      { url: push.url, token: push.token, contextId, origin: ctx.origin },
      pushDeps(),
    );
  if (streaming) return stream(ctx, started.runId, contextId);
  const blocking =
    ctx.version === "0.3"
      ? configuration?.blocking === true
      : configuration?.returnImmediately !== true;
  const view = blocking
    ? await waitForSettled(ctx, started.runId, ctx.deps.blockingWaitMs ?? A2A_BLOCKING_WAIT_MS)
    : await ctx.backend.getRun(started.runId);
  if (view === null) return taskNotFound(ctx);
  const task = taskOf(ctx, view, contextId);
  return reply(rpcResult(ctx.id, ctx.version === "0.3" ? toLegacyTask(task) : { task }));
}

function stream(ctx: Ctx, runId: string, contextId: string): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamResponse) => {
        const result = ctx.version === "0.3" ? toLegacyEvent(event) : event;
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(rpcResult(ctx.id, result))}\n\n`),
        );
      };
      try {
        const deadline = Date.now() + (ctx.deps.streamMaxMs ?? A2A_STREAM_MAX_MS);
        let view = await ctx.backend.getRun(runId);
        if (view === null) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify(rpcError(ctx.id, A2A_ERRORS.taskNotFound, "The task disappeared."))}\n\n`,
            ),
          );
          return;
        }
        let task = taskOf(ctx, view, contextId);
        send({ task });
        let announced: TaskState | null = null;
        while (!settled(task.status.state) && Date.now() < deadline) {
          await sleep(ctx.deps.pollMs ?? A2A_POLL_MS);
          view = (await ctx.backend.getRun(runId)) ?? view;
          const next = taskOf(ctx, view, contextId);
          if (next.status.state !== task.status.state && !settled(next.status.state)) {
            send(statusUpdateOf(next));
            announced = next.status.state;
          }
          task = next;
        }
        if (settled(task.status.state) && announced !== task.status.state) {
          if (announced === null && !isTerminalState(task.status.state)) send(statusUpdateOf(task));
          else {
            for (const update of artifactUpdatesOf(task)) send(update);
            send(statusUpdateOf(task));
          }
        }
      } catch (error) {
        console.error("a2a stream failed", error instanceof Error ? error.name : "unknown");
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

async function getTask(ctx: Ctx, params: unknown): Promise<Response> {
  const parsed = TaskIdParamsSchema.safeParse(params);
  if (!parsed.success) return invalidParams(ctx, "params.id is required.");
  const owned = await ownedRun(ctx, parsed.data.id);
  if (owned === null) return taskNotFound(ctx);
  const view = await ctx.backend.getRun(parsed.data.id);
  if (view === null) return taskNotFound(ctx);
  return reply(rpcResult(ctx.id, present(ctx, taskOf(ctx, view, owned.contextId))));
}

async function cancelTask(ctx: Ctx, params: unknown): Promise<Response> {
  const parsed = TaskIdParamsSchema.safeParse(params);
  if (!parsed.success) return invalidParams(ctx, "params.id is required.");
  const owned = await ownedRun(ctx, parsed.data.id);
  if (owned === null) return taskNotFound(ctx);
  const notCancelable = () =>
    reply(rpcError(ctx.id, A2A_ERRORS.taskNotCancelable, "The task has already finished."));
  const before = await ctx.backend.getRun(parsed.data.id);
  if (before === null) return taskNotFound(ctx);
  if (isTerminalState(stateOf(before))) return notCancelable();
  const cancel = ctx.backend.cancelRun?.bind(ctx.backend);
  if (cancel === undefined) return notCancelable();
  try {
    const view = await cancel(parsed.data.id);
    if (view === null) return taskNotFound(ctx);
    return reply(rpcResult(ctx.id, present(ctx, taskOf(ctx, view, owned.contextId))));
  } catch (error) {
    if (error instanceof BackendError) return notCancelable();
    throw error;
  }
}

async function subscribe(ctx: Ctx, params: unknown): Promise<Response> {
  const parsed = TaskIdParamsSchema.safeParse(params);
  if (!parsed.success) return invalidParams(ctx, "params.id is required.");
  const owned = await ownedRun(ctx, parsed.data.id);
  if (owned === null) return taskNotFound(ctx);
  const view = await ctx.backend.getRun(parsed.data.id);
  if (view === null) return taskNotFound(ctx);
  if (isTerminalState(stateOf(view)))
    return reply(
      rpcError(ctx.id, A2A_ERRORS.unsupportedOperation, "The task has already finished."),
    );
  return stream(ctx, parsed.data.id, owned.contextId);
}

async function listTasks(ctx: Ctx, params: unknown): Promise<Response> {
  const parsed = ListTasksParamsSchema.safeParse(params);
  if (!parsed.success) return invalidParams(ctx, "The list parameters are not valid.");
  const runs = await ctx.backend.listRuns(50);
  const tasks: A2aTask[] = [];
  for (const run of runs) {
    if (tasks.length >= (parsed.data.pageSize ?? 20)) break;
    const owned = await ownedRun(ctx, run.id);
    if (owned === null) continue;
    if (parsed.data.contextId !== undefined && owned.contextId !== parsed.data.contextId) continue;
    const view = await ctx.backend.getRun(run.id);
    if (view !== null) tasks.push(taskOf(ctx, view, owned.contextId));
  }
  return reply(rpcResult(ctx.id, { tasks, nextPageToken: "", pageSize: tasks.length }));
}

function pushInput(params: z.infer<typeof CreatePushConfigParamsSchema>) {
  const nested = params.pushNotificationConfig ?? params.config;
  return { url: params.url ?? nested?.url, token: params.token ?? nested?.token };
}

function configView(ctx: Ctx, config: { id: string; taskId: string; url: string; token?: string }) {
  return ctx.version === "0.3"
    ? {
        taskId: config.taskId,
        pushNotificationConfig: {
          id: config.id,
          url: config.url,
          ...(config.token === undefined ? {} : { token: config.token }),
        },
      }
    : config;
}

async function createPush(ctx: Ctx, params: unknown): Promise<Response> {
  const parsed = CreatePushConfigParamsSchema.safeParse(params);
  if (!parsed.success) return invalidParams(ctx, "params.taskId and a url are required.");
  const input = pushInput(parsed.data);
  if (input.url === undefined) return invalidParams(ctx, "The push config needs a url.");
  const owned = await ownedRun(ctx, parsed.data.taskId);
  if (owned === null) return taskNotFound(ctx);
  try {
    const config = await createPushConfig(
      ctx.app,
      pushScope(ctx, parsed.data.taskId),
      { url: input.url, token: input.token, contextId: owned.contextId, origin: ctx.origin },
      pushDeps(),
    );
    return reply(rpcResult(ctx.id, configView(ctx, config)));
  } catch (error) {
    if (error instanceof PushConfigError) return pushError(ctx, error);
    throw error;
  }
}

async function pushRefs(ctx: Ctx, params: unknown) {
  const parsed = PushConfigRefParamsSchema.safeParse(params);
  const taskId = parsed.success ? (parsed.data.taskId ?? parsed.data.id) : undefined;
  if (!parsed.success || taskId === undefined) return null;
  const owned = await ownedRun(ctx, taskId);
  if (owned === null) return { taskId, owned: false as const };
  const configId =
    parsed.data.pushNotificationConfigId ??
    (parsed.data.taskId === undefined ? undefined : parsed.data.id);
  return { taskId, owned: true as const, configId };
}

async function listPush(ctx: Ctx, params: unknown): Promise<Response> {
  const refs = await pushRefs(ctx, params);
  if (refs === null) return invalidParams(ctx, "params.taskId is required.");
  if (!refs.owned) return taskNotFound(ctx);
  const configs = await listPushConfigs(ctx.app, pushScope(ctx, refs.taskId));
  return reply(
    rpcResult(
      ctx.id,
      ctx.version === "0.3"
        ? configs.map((config) => configView(ctx, config))
        : { configs, nextPageToken: "" },
    ),
  );
}

async function getPush(ctx: Ctx, params: unknown): Promise<Response> {
  const refs = await pushRefs(ctx, params);
  if (refs === null) return invalidParams(ctx, "params.taskId is required.");
  if (!refs.owned) return taskNotFound(ctx);
  const configs = await listPushConfigs(ctx.app, pushScope(ctx, refs.taskId));
  const config =
    refs.configId === undefined ? configs[0] : configs.find((c) => c.id === refs.configId);
  if (config === undefined) return invalidParams(ctx, "No push config with that id on this task.");
  return reply(rpcResult(ctx.id, configView(ctx, config)));
}

async function deletePush(ctx: Ctx, params: unknown): Promise<Response> {
  const refs = await pushRefs(ctx, params);
  if (refs === null) return invalidParams(ctx, "params.taskId and params.id are required.");
  if (!refs.owned) return taskNotFound(ctx);
  if (refs.configId === undefined)
    return invalidParams(ctx, "params.taskId and params.id are required.");
  const deleted = await deletePushConfig(ctx.app, pushScope(ctx, refs.taskId), refs.configId);
  if (!deleted) return invalidParams(ctx, "No push config with that id on this task.");
  return reply(rpcResult(ctx.id, {}));
}

function dispatch(ctx: Ctx, request: A2aRequest): Promise<Response> {
  switch (request.method) {
    case "SendMessage":
      return sendMessage(ctx, request.params, false);
    case "SendStreamingMessage":
      return sendMessage(ctx, request.params, true);
    case "GetTask":
      return getTask(ctx, request.params);
    case "CancelTask":
      return cancelTask(ctx, request.params);
    case "SubscribeToTask":
      return subscribe(ctx, request.params);
    case "ListTasks":
      return listTasks(ctx, request.params);
    case "CreateTaskPushNotificationConfig":
      return createPush(ctx, request.params);
    case "GetTaskPushNotificationConfig":
      return getPush(ctx, request.params);
    case "ListTaskPushNotificationConfigs":
      return listPush(ctx, request.params);
    case "DeleteTaskPushNotificationConfig":
      return deletePush(ctx, request.params);
    case "GetExtendedAgentCard":
      return Promise.resolve(
        reply(
          rpcError(
            ctx.id,
            A2A_ERRORS.extendedAgentCardNotConfigured,
            "Delegate has no extended agent card; the public card is complete.",
          ),
        ),
      );
  }
}

export type { RpcErrorBody };
