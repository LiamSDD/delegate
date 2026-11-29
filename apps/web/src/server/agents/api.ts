import {
  type AgentChannel,
  type AgentReplyFormat,
  type AgentSpec,
  AgentSpecSchema,
  CustomAgentInputSchema,
  withAssistantKnowledge,
} from "@delegate/runtime";
import type {
  AgentAssistantLink,
  AgentChildRunRequest,
  CustomAgentMissionDeps,
} from "@delegate/runtime/server";
import { runs, withTenant } from "@delegate/db";
import {
  type Agent,
  AgentSpecBodySchema,
  type CreatedAgent,
  CreateAgentRequestSchema,
  type RunAgentRequest,
  RunAgentRequestSchema,
  type UpdatedAgent,
  UpdateAgentRequestSchema,
} from "@delegate/sdk/contract";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { type InteropEnv, type InteropFeature, isInteropEnabled } from "@/flags";
import { AGENT_MISSION_ID, RUNNABLE_MISSION_IDS } from "@/lib/m2-contract";
import { normaliseCompanyUrl } from "@/lib/runs/company-url";

import {
  type ApiDeps,
  apiError,
  clientIp,
  CreateRunRequestSchema,
  isSameOrigin,
  NO_STORE,
  readCookie,
  readJson,
  retryAfterSeconds,
  runsPausedResponse,
  serializeSessionCookie,
  type StartRunResult,
  startRunForSession,
  unauthorized,
} from "../api";
import { authenticateBearer, hasBearer } from "../api-tokens";
import type { AppDatabase } from "../db";
import { executeRun } from "../execute-run";
import { type AgentRunSource, agentRunSettled, agentRunStarted } from "../flows/agent-events";
import { createDbLease } from "../leases";
import { siteOrigin } from "../origin";
import { createRunRecord, type RunContext } from "../runs";
import { agentHistoryAccess } from "./conversation";
import { type AgentLimits, agentLimits, type AgentRunQuota, quotaLimiter } from "./limits";
import { agentMemoryAccess } from "./memory";
import {
  type GuestSession,
  readGuest,
  resolveGuest,
  SESSION_COOKIE,
  signSession,
} from "../session";
import { readAutomation, readRunsPaused } from "../workspace-settings";
import {
  AgentLimitError,
  AgentNotFoundError,
  AgentSlugTakenError,
  agentStore,
  AgentVersionConflictError,
  type CustomAgent,
} from "./store";

export const AGENT_BODY_MAX_BYTES = 256 * 1024;
export const AGENT_RUN_BODY_MAX_BYTES = 40 * 1024;
export const AGENT_BUSY_MESSAGE = "Busy right now, try again in a minute.";

export interface InteropSwitch {
  env: InteropEnv;
  flags?: Readonly<Record<InteropFeature, boolean>>;
}

export interface AgentsDeps extends InteropSwitch {
  api: ApiDeps;
}

export function agentsEnabled(deps: InteropSwitch | undefined): boolean {
  return deps !== undefined && isInteropEnabled("agentBuilder", deps.env, deps.flags);
}

export type AgentErrorCode =
  | "not_found"
  | "invalid_request"
  | "slug_taken"
  | "version_conflict"
  | "agent_limit"
  | "rate_limited";

const AGENT_ERROR_STATUS: Record<AgentErrorCode, number> = {
  not_found: 404,
  invalid_request: 400,
  slug_taken: 409,
  version_conflict: 409,
  agent_limit: 409,
  rate_limited: 429,
};

export class AgentApiError extends Error {
  override readonly name = "AgentApiError";
  readonly status: number;
  constructor(
    readonly code: AgentErrorCode,
    message: string,
    readonly extra: { issues?: string[]; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.status = AGENT_ERROR_STATUS[code];
  }
}

export function agentNotFound(): AgentApiError {
  return new AgentApiError("not_found", "No agent with that id or slug is visible here.");
}

function issuesOf(error: z.ZodError, prefix: string): string[] {
  return error.issues.map(
    (issue) =>
      `${[prefix, ...issue.path.map(String)].filter((part) => part !== "").join(".")}: ${issue.message}`,
  );
}

function parsed<T extends z.ZodType>(schema: T, value: unknown, what: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new AgentApiError("invalid_request", `The ${what} is not valid.`, {
    issues: issuesOf(result.error, ""),
  });
}

export function unstartableMissionIssues(spec: AgentSpec): string[] {
  return spec.tools.flatMap((tool, index) =>
    tool.kind === "mission" && !(RUNNABLE_MISSION_IDS as readonly string[]).includes(tool.missionId)
      ? [
          `spec.tools.${String(index)}.missionId: a saved agent cannot start ${tool.missionId} runs; use one of ${RUNNABLE_MISSION_IDS.join(", ")}`,
        ]
      : [],
  );
}

export function parseAgentSpec(value: unknown): AgentSpec {
  const result = AgentSpecSchema.safeParse(value);
  if (!result.success)
    throw new AgentApiError("invalid_request", "The agent definition is not valid.", {
      issues: issuesOf(result.error, "spec"),
    });
  const unstartable = unstartableMissionIssues(result.data);
  if (unstartable.length > 0)
    throw new AgentApiError("invalid_request", "The agent definition is not valid.", {
      issues: unstartable,
    });
  return result.data;
}

export async function storeCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw agentNotFound();
    if (error instanceof AgentLimitError)
      throw new AgentApiError(
        "agent_limit",
        `A workspace can have at most ${String(error.limit)} agents. Archive one to make room.`,
      );
    if (error instanceof AgentSlugTakenError)
      throw new AgentApiError("slug_taken", error.message, { issues: ["spec.slug: already used"] });
    if (error instanceof AgentVersionConflictError)
      throw new AgentApiError(
        "version_conflict",
        `Someone saved this agent since you read it (now version ${String(error.currentVersion)}). Read it again and reapply your edit.`,
      );
    throw error;
  }
}

export function agentResource(agent: CustomAgent, origin: string): Agent {
  const body = AgentSpecBodySchema.parse(agent.spec);
  return {
    id: agent.id,
    slug: agent.slug,
    name: agent.spec.name,
    description: agent.spec.description,
    version: agent.version,
    specHash: agent.specHash,
    spec: body,
    webhook: {
      enabled: agent.webhookTokenPrefix !== null,
      tokenPrefix: agent.webhookTokenPrefix,
    },
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    webUrl: `${origin}/studio/agents/${agent.id}`,
  };
}

export async function listAgents(app: AppDatabase, session: GuestSession): Promise<CustomAgent[]> {
  return agentStore(app, session).list();
}

export async function readAgent(
  app: AppDatabase,
  session: GuestSession,
  ref: string,
): Promise<CustomAgent> {
  const agent = await agentStore(app, session).get(ref);
  if (agent?.workspaceId !== session.workspaceId) throw agentNotFound();
  return agent;
}

export interface SiteIndex {
  indexRunId: string | null;
  indexDeferred: boolean;
}

export interface SavedAgent extends SiteIndex {
  agent: CustomAgent;
}

async function indexSite(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  deps: ApiDeps,
): Promise<SiteIndex> {
  try {
    return await startSiteIndexRun(app, session, agent, deps);
  } catch (error) {
    console.error(
      "starting the site index run failed",
      agent.id,
      error instanceof Error ? error.name : "",
    );
    return { indexRunId: null, indexDeferred: true };
  }
}

export async function createAgent(
  app: AppDatabase,
  session: GuestSession,
  body: unknown,
  deps: ApiDeps,
): Promise<SavedAgent> {
  const request = parsed(CreateAgentRequestSchema.extend({ spec: z.unknown() }), body, "request");
  const spec = parseAgentSpec(request.spec);
  const agent = await storeCall(() => agentStore(app, session).create(spec));
  await scheduleOnSave(agent, deps);
  await checkOnSave(app, session, agent, deps);
  return { agent, ...(await indexSite(app, session, agent, deps)) };
}

async function scheduleOnSave(agent: CustomAgent, deps: ApiDeps): Promise<void> {
  if (!agent.spec.triggers.some((trigger) => trigger.kind === "schedule")) return;
  try {
    const [{ scheduleAgentTick }, { flowDeps }] = await Promise.all([
      import("./schedule"),
      import("../flows/deps"),
    ]);
    await scheduleAgentTick(agent.id, agent.spec, deps.now?.() ?? new Date(), flowDeps(deps).queue);
  } catch (error) {
    console.error("scheduling the agent failed", error instanceof Error ? error.name : "");
  }
}

async function checkOnSave(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  deps: ApiDeps,
): Promise<void> {
  if (agent.spec.evals.length === 0 || deps.runner().execution !== "live") return;
  try {
    const { startAgentChecks } = await import("./checks");
    await startAgentChecks(app, session, agent, deps);
  } catch (error) {
    console.error("starting the agent's checks failed", error instanceof Error ? error.name : "");
  }
}

export async function updateAgent(
  app: AppDatabase,
  session: GuestSession,
  ref: string,
  body: unknown,
  deps: ApiDeps,
): Promise<SavedAgent> {
  const request = parsed(UpdateAgentRequestSchema.extend({ spec: z.unknown() }), body, "request");
  const spec = parseAgentSpec(request.spec);
  const current = await readAgent(app, session, ref);
  const agent = await storeCall(() =>
    agentStore(app, session).update(current.id, spec, request.version),
  );
  if (agent.specHash !== current.specHash) {
    await scheduleOnSave(agent, deps);
    await checkOnSave(app, session, agent, deps);
  }
  return { agent, ...(await indexSite(app, session, agent, deps)) };
}

export async function archiveAgent(
  app: AppDatabase,
  session: GuestSession,
  ref: string,
): Promise<void> {
  const current = await readAgent(app, session, ref);
  if (!(await agentStore(app, session).archive(current.id))) throw agentNotFound();
}

export interface AgentRunOrigin {
  channel: AgentChannel;
  visitor?: string | undefined;
  source?: AgentRunSource | undefined;
  replyFormat?: AgentReplyFormat | undefined;
  check?: { batchId: string; index: number } | undefined;
}

export function agentRunInput(
  agent: CustomAgent,
  request: RunAgentRequest,
  origin: AgentRunOrigin = { channel: "chat" },
) {
  return CustomAgentInputSchema.parse({
    agentId: agent.id,
    specHash: agent.specHash,
    spec: agent.spec,
    message: request.message,
    ...(request.contextId === undefined ? {} : { contextId: request.contextId }),
    channel: origin.channel,
    ...(origin.visitor === undefined ? {} : { visitor: origin.visitor }),
    ...(origin.replyFormat === undefined ? {} : { replyFormat: origin.replyFormat }),
    ...(origin.check === undefined ? {} : { check: origin.check }),
  });
}

function limitsOf(deps: ApiDeps): AgentLimits {
  return deps.agentLimits ?? agentLimits();
}

export function takeAgentChange(
  deps: ApiDeps,
  request: Request,
): { ok: true } | { ok: false; retryAfterMs: number } {
  return limitsOf(deps).changes.take(clientIp(request));
}

export function busyResponse(headers: Record<string, string>, retryAfterMs: number): Response {
  return apiError(429, "rate_limited", AGENT_BUSY_MESSAGE, {
    headers: { "Retry-After": retryAfterSeconds(retryAfterMs), ...headers },
  });
}

export function busy(headers: Record<string, string>, retryAfterMs: number): StartRunResult {
  return { ok: false, response: busyResponse(headers, retryAfterMs) };
}

interface ScheduledRun {
  missionId: typeof AGENT_MISSION_ID | "build-agent";
  input: Record<string, unknown>;
  autoApprovePlan: boolean;
}

async function scheduleRun(
  app: AppDatabase,
  session: GuestSession,
  run: ScheduledRun,
  deps: ApiDeps,
  onCreated?: (ctx: RunContext) => Promise<void>,
  onSettled?: (ctx: RunContext) => Promise<void>,
): Promise<string> {
  const runner = deps.runner();
  const { runId } = await createRunRecord(app, session, {
    missionId: run.missionId,
    input: run.input,
    execution: runner.execution,
  });
  const ctx: RunContext = { runId, workspaceId: session.workspaceId, userId: session.userId };
  if (onCreated !== undefined) await onCreated(ctx);
  const connections =
    runner.execution === "live" && deps.connections !== undefined
      ? await deps.connections(app, ctx).catch((error: unknown) => {
          console.error(
            "loading connectors failed",
            runId,
            error instanceof Error ? error.name : "",
          );
          return undefined;
        })
      : undefined;
  deps.schedule(() =>
    executeRun({
      app,
      ctx,
      missionId: run.missionId,
      input: run.input,
      runner: runner.run,
      registry: deps.registry,
      autoApprovePlan: run.autoApprovePlan,
      customAgent: customAgentDeps(app, session, deps),
      ...(connections === undefined ? {} : { connections }),
      ...(runner.execution === "live" ? { lease: createDbLease(app, ctx) } : {}),
      ...(onSettled === undefined ? {} : { onSettled: () => onSettled(ctx) }),
    }),
  );
  return runId;
}

export async function startAgentRun(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  request: RunAgentRequest,
  deps: ApiDeps,
  headers: Record<string, string> = {},
  options: {
    quota: AgentRunQuota;
    onCreated?: (ctx: RunContext) => Promise<void>;
    origin?: AgentRunOrigin;
  } = { quota: "session" },
): Promise<StartRunResult> {
  if ((await readRunsPaused(app, session)) !== null)
    return { ok: false, response: runsPausedResponse(headers) };
  const quota =
    options.quota === "session"
      ? deps.guestLimiter.take(session.userId)
      : quotaLimiter(limitsOf(deps), options.quota).take(
          options.quota === "embed" ? agent.id : session.workspaceId,
        );
  if (!quota.ok) return busy(headers, quota.retryAfterMs);
  const origin: AgentRunOrigin = options.origin ?? {
    channel: options.quota === "session" ? "chat" : "trigger",
  };
  const input = agentRunInput(agent, request, origin);
  const source: AgentRunSource =
    origin.source ?? (origin.channel === "trigger" ? "workflow" : origin.channel);
  const quiet = origin.check !== undefined;
  const runId = await scheduleRun(
    app,
    session,
    { missionId: AGENT_MISSION_ID, input, autoApprovePlan: false },
    deps,
    options.onCreated,
    quiet
      ? undefined
      : (ctx) =>
          agentRunSettled(
            app,
            session,
            { agentId: agent.id, runId: ctx.runId, origin: source },
            deps,
          ),
  );
  if (!quiet)
    agentRunStarted(
      app,
      session,
      { agentId: agent.id, runId, message: input.message, origin: source },
      deps,
    );
  return { ok: true, runId };
}

export async function runAgent(
  app: AppDatabase,
  session: GuestSession,
  ref: string,
  body: unknown,
  deps: ApiDeps,
  headers: Record<string, string> = {},
  origin: AgentRunOrigin = { channel: "chat", visitor: session.userId },
): Promise<StartRunResult> {
  const request = parsed(RunAgentRequestSchema, body, "message");
  const agent = await readAgent(app, session, ref);
  return startAgentRun(app, session, agent, request, deps, headers, { quota: "session", origin });
}

export function sitesToIndex(spec: AgentSpec): string[] {
  const urls = spec.knowledge.flatMap((source) => {
    if (source.kind !== "site") return [];
    const url = normaliseCompanyUrl(source.url);
    return url.ok ? [url.url] : [];
  });
  return [...new Set(urls)];
}

async function latestSiteIndexRun(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  url: string,
): Promise<{ id: string; status: string } | null> {
  const [latest] = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({ id: runs.id, status: runs.status })
      .from(runs)
      .where(
        and(
          eq(runs.workspaceId, session.workspaceId),
          eq(runs.mission, "build-agent"),
          sql`${runs.input}->>'agentId' = ${agentId}`,
          sql`${runs.input}->>'url' = ${url}`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(1),
  );
  return latest ?? null;
}

const NOT_INDEXING: SiteIndex = { indexRunId: null, indexDeferred: false };
const INDEX_DEFERRED: SiteIndex = { indexRunId: null, indexDeferred: true };

export async function startSiteIndexRun(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  deps: ApiDeps,
): Promise<SiteIndex> {
  if (deps.runner().execution !== "live") return NOT_INDEXING;
  let result: SiteIndex = NOT_INDEXING;
  for (const url of sitesToIndex(agent.spec)) {
    const site = await indexOneSite(app, session, agent, url, deps);
    result = {
      indexRunId: result.indexRunId ?? site.indexRunId,
      indexDeferred: result.indexDeferred || site.indexDeferred,
    };
  }
  return result;
}

async function indexOneSite(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  url: string,
  deps: ApiDeps,
): Promise<SiteIndex> {
  const latest = await latestSiteIndexRun(app, session, agent.id, url);
  if (latest?.status === "completed") return NOT_INDEXING;
  if (latest !== null && latest.status !== "failed")
    return { indexRunId: latest.id, indexDeferred: false };
  if ((await readRunsPaused(app, session)) !== null) return INDEX_DEFERRED;
  if (!deps.guestLimiter.take(session.userId).ok) return INDEX_DEFERRED;
  const host = new URL(url).hostname.replace(/^www\./, "");
  const automation = await readAutomation(app, session);
  const indexRunId = await scheduleRun(
    app,
    session,
    {
      missionId: "build-agent",
      input: {
        url,
        goal: `Answer visitors' questions about ${host} from its own pages, with a citation for every answer.`,
        name: agent.spec.name.slice(0, 80),
        agentId: agent.id,
      },
      autoApprovePlan: automation.autoApprovePlans,
    },
    deps,
  );
  return { indexRunId, indexDeferred: false };
}

export async function attachAssistantToAgent(
  app: AppDatabase,
  session: GuestSession,
  link: AgentAssistantLink,
): Promise<void> {
  const store = agentStore(app, session);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const agent = await store.get(link.agentId);
    if (agent === null) throw new Error("The agent was archived before its assistant was ready.");
    const next = withAssistantKnowledge(agent.spec, link.assistantId);
    if (next === agent.spec) return;
    try {
      await store.update(agent.id, next, agent.version);
      return;
    } catch (error) {
      if (!(error instanceof AgentVersionConflictError) || attempt === 1) throw error;
    }
  }
}

const CHILD_INPUT_KEYS = ["url", "goal", "focus", "department", "name", "opportunityId", "ref"];

function childRequest(request: AgentChildRunRequest) {
  const runnable = (RUNNABLE_MISSION_IDS as readonly string[]).includes(request.missionId);
  if (!runnable)
    throw new Error(`Starting a ${request.missionId} run from a saved agent is not available yet.`);
  const raw = z.record(z.string(), z.unknown()).parse(request.input);
  const input = Object.fromEntries(
    Object.entries(raw).filter(([key]) => CHILD_INPUT_KEYS.includes(key)),
  );
  const result = CreateRunRequestSchema.safeParse({
    missionId: request.missionId,
    input,
    ...(request.missionId === "build-agent" ? {} : { parentRunId: request.parentRunId }),
  });
  if (!result.success)
    throw new Error(
      `The ${request.missionId} input is not valid: ${issuesOf(result.error, "").slice(0, 3).join("; ")}`,
    );
  return result.data;
}

async function refusalMessage(response: Response): Promise<string> {
  const body = z
    .object({ error: z.object({ message: z.string() }) })
    .safeParse(await response.json().catch(() => null));
  return body.success ? body.data.error.message : AGENT_BUSY_MESSAGE;
}

export function customAgentDeps(
  app: AppDatabase,
  session: GuestSession,
  deps: ApiDeps,
): CustomAgentMissionDeps {
  return {
    async startChildRun(request) {
      const started = await startRunForSession(app, session, childRequest(request), deps, {
        autoApprovePlan: false,
      });
      if (!started.ok) throw new Error(await refusalMessage(started.response));
      return { runId: started.runId };
    },
    startableMissions: RUNNABLE_MISSION_IDS,
    attachAssistant: (link) => attachAssistantToAgent(app, session, link),
    memory: agentMemoryAccess(app, session),
    history: agentHistoryAccess(app, session),
  };
}

export interface Caller {
  app: AppDatabase;
  session: GuestSession;
  headers: Record<string, string>;
}

async function caller(
  request: Request,
  deps: AgentsDeps,
  mode: "read" | "write" | "create",
): Promise<Caller | Response> {
  const app = await deps.api.app();
  if (hasBearer(request)) {
    const session = await authenticateBearer(app, request);
    return session === null ? unauthorized() : { app, session, headers: {} };
  }
  if (mode !== "read" && !isSameOrigin(request))
    return apiError(403, "forbidden_origin", "Cross-origin requests cannot change agents.");
  const secret = deps.api.secret();
  if (mode === "create") {
    const { session, issued } = await resolveGuest(
      app,
      readCookie(request, SESSION_COOKIE),
      secret,
    );
    return {
      app,
      session,
      headers: issued
        ? {
            "Set-Cookie": serializeSessionCookie(signSession(session, secret), deps.api.production),
          }
        : {},
    };
  }
  const session = await readGuest(app, readCookie(request, SESSION_COOKIE), secret);
  return session === null ? failure(agentNotFound()) : { app, session, headers: {} };
}

export function failure(error: AgentApiError, headers: Record<string, string> = {}): Response {
  return apiError(error.status, error.code, error.message, {
    ...(error.extra.issues === undefined ? {} : { issues: error.extra.issues }),
    headers: { ...headers, ...error.extra.headers },
  });
}

export async function guarded(
  request: Request,
  deps: AgentsDeps,
  mode: "read" | "write" | "create",
  work: (caller: Caller) => Promise<Response>,
): Promise<Response> {
  if (!agentsEnabled(deps)) return failure(agentNotFound());
  let who: Caller | Response;
  try {
    who = await caller(request, deps, mode);
  } catch (error) {
    console.error("agents request failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The request failed on the server.");
  }
  if (who instanceof Response) return who;
  try {
    return await work(who);
  } catch (error) {
    if (error instanceof AgentApiError) return failure(error, who.headers);
    console.error("agents request failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The request failed on the server.", { headers: who.headers });
  }
}

export async function body(request: Request, maxBytes: number): Promise<unknown> {
  const read = await readJson(request, maxBytes);
  if (read instanceof Response) {
    const envelope = z.object({ error: z.object({ message: z.string() }) }).safeParse(
      await read
        .clone()
        .json()
        .catch(() => null),
    );
    throw new AgentApiError(
      "invalid_request",
      envelope.success ? envelope.data.error.message : "The request body is not valid.",
    );
  }
  return read.value;
}

export function json(value: unknown, status: number, headers: Record<string, string>): Response {
  return Response.json(value, { status, headers: { ...NO_STORE, ...headers } });
}

export function handleListAgents(request: Request, deps: AgentsDeps): Promise<Response> {
  return guarded(request, deps, "read", async ({ app, session, headers }) => {
    const origin = siteOrigin(request);
    const agents = await listAgents(app, session);
    return json({ data: agents.map((agent) => agentResource(agent, origin)) }, 200, headers);
  });
}

export function handleCreateAgent(request: Request, deps: AgentsDeps): Promise<Response> {
  return guarded(request, deps, "create", async ({ app, session, headers }) => {
    const change = takeAgentChange(deps.api, request);
    if (!change.ok) return busyResponse(headers, change.retryAfterMs);
    const { agent, indexRunId, indexDeferred } = await createAgent(
      app,
      session,
      await body(request, AGENT_BODY_MAX_BYTES),
      deps.api,
    );
    const created: CreatedAgent = {
      ...agentResource(agent, siteOrigin(request)),
      indexRunId,
      indexDeferred,
    };
    return json(created, 201, headers);
  });
}

export function handleGetAgent(request: Request, ref: string, deps: AgentsDeps): Promise<Response> {
  return guarded(request, deps, "read", async ({ app, session, headers }) =>
    json(agentResource(await readAgent(app, session, ref), siteOrigin(request)), 200, headers),
  );
}

export function handleUpdateAgent(
  request: Request,
  ref: string,
  deps: AgentsDeps,
): Promise<Response> {
  return guarded(request, deps, "write", async ({ app, session, headers }) => {
    const { agent, indexRunId, indexDeferred } = await updateAgent(
      app,
      session,
      ref,
      await body(request, AGENT_BODY_MAX_BYTES),
      deps.api,
    );
    const updated: UpdatedAgent = {
      ...agentResource(agent, siteOrigin(request)),
      indexRunId,
      indexDeferred,
    };
    return json(updated, 200, headers);
  });
}

export function handleArchiveAgent(
  request: Request,
  ref: string,
  deps: AgentsDeps,
): Promise<Response> {
  return guarded(request, deps, "write", async ({ app, session, headers }) => {
    await archiveAgent(app, session, ref);
    return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } });
  });
}

export function handleRotateWebhookToken(
  request: Request,
  ref: string,
  deps: AgentsDeps,
): Promise<Response> {
  return guarded(request, deps, "write", async ({ app, session, headers }) => {
    if (!isInteropEnabled("agentTriggers", deps.env, deps.flags)) throw agentNotFound();
    const agent = await readAgent(app, session, ref);
    const change = takeAgentChange(deps.api, request);
    if (!change.ok) return busyResponse(headers, change.retryAfterMs);
    const token = await storeCall(() => agentStore(app, session).rotateWebhookToken(agent.id));
    return json(
      {
        token,
        tokenPrefix: token.slice(0, 14),
        hookUrl: `${siteOrigin(request)}/api/hooks/agents/${agent.id}`,
      },
      201,
      headers,
    );
  });
}

export function handleRunAgent(request: Request, ref: string, deps: AgentsDeps): Promise<Response> {
  return guarded(request, deps, "write", async ({ app, session, headers }) => {
    const network = deps.api.ipLimiter.take(clientIp(request));
    if (!network.ok) return busyResponse(headers, network.retryAfterMs);
    const started = await runAgent(
      app,
      session,
      ref,
      await body(request, AGENT_RUN_BODY_MAX_BYTES),
      deps.api,
      headers,
      hasBearer(request) ? { channel: "api" } : { channel: "chat", visitor: session.userId },
    );
    if (!started.ok) return started.response;
    return json(
      { runId: started.runId, webUrl: `${siteOrigin(request)}/runs/${started.runId}` },
      201,
      headers,
    );
  });
}
