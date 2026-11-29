import {
  AgentApiKeyLimitError,
  AgentKnowledgeLimitError,
  createAgentApiKey,
  deleteAgentMemories,
  listAgentApiKeys,
  listAgentKnowledge,
  listAgentMemories,
  resolvePublicAgent,
  revokeAgentApiKey,
  updateAgentMemory,
} from "@delegate/db/custom-agents";
import { runs, withTenant } from "@delegate/db";
import {
  AGENT_VISITOR_PATTERN,
  AgentMemoryFactTextSchema,
  AgentReplySchema,
  AGENT_REPLY_KIND,
  isSharedPublicly,
  type RunEvent,
} from "@delegate/runtime";
import { RunAgentRequestSchema } from "@delegate/sdk/contract";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { isInteropEnabled } from "@/flags";
import { AGENT_MISSION_ID } from "@/lib/m2-contract";

import { apiError, clientIp, isSameOrigin, NO_STORE } from "../api";
import type { AppDatabase } from "../db";
import { readEvents } from "../runs";
import type { GuestSession } from "../session";
import { SSE_HEADERS } from "../sse";
import {
  AGENT_RUN_BODY_MAX_BYTES,
  AgentApiError,
  type AgentsDeps,
  agentsEnabled,
  body,
  busyResponse,
  guarded,
  json,
  readAgent,
  startAgentRun,
  takeAgentChange,
} from "./api";
import { AGENT_BUNDLE_MAX_BYTES, exportAgentBundle, importAgentBundle } from "./bundle";
import {
  addAgentKnowledge,
  type KnowledgeInput,
  KnowledgeJsonSchema,
  type KnowledgeServices,
  knowledgeView,
  removeAgentKnowledge,
} from "./knowledge";
import { KNOWLEDGE_FILE_MAX_BYTES } from "./extract";
import { agentStore } from "./store";

export interface AgentStudioDeps extends AgentsDeps {
  knowledge: () => KnowledgeServices;
  follow?: { pollMs?: number; maxMs?: number };
}

export function agentStudioEnabled(deps: AgentsDeps): boolean {
  return agentsEnabled(deps) && isInteropEnabled("agentStudio", deps.env, deps.flags);
}

export function agentEmbedEnabled(deps: AgentsDeps): boolean {
  return agentStudioEnabled(deps) && isInteropEnabled("agentEmbed", deps.env, deps.flags);
}

function studioGuarded(
  request: Request,
  deps: AgentStudioDeps,
  mode: "read" | "write" | "create",
  work: Parameters<typeof guarded>[3],
): Promise<Response> {
  if (!agentStudioEnabled(deps))
    return Promise.resolve(
      apiError(404, "not_found", "No agent with that id or slug is visible here."),
    );
  return guarded(request, deps, mode, work);
}

export function handleListKnowledge(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const rows = await listAgentKnowledge(app.db, session, agent.id);
    return json({ data: rows.map(knowledgeView) }, 200, headers);
  });
}

async function knowledgeInput(request: Request): Promise<KnowledgeInput> {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (type.startsWith("multipart/form-data")) {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > KNOWLEDGE_FILE_MAX_BYTES + 64 * 1024)
      throw new AgentApiError("invalid_request", "Files can be at most 5 MB.");
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File))
      throw new AgentApiError("invalid_request", "Attach one file in the field named file.");
    if (file.size > KNOWLEDGE_FILE_MAX_BYTES)
      throw new AgentApiError("invalid_request", "Files can be at most 5 MB.");
    return {
      kind: "file",
      name: file.name.slice(0, 200),
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
  }
  const parsed = KnowledgeJsonSchema.safeParse(await body(request, 512 * 1024));
  if (!parsed.success)
    throw new AgentApiError("invalid_request", "Send a file, an https URL or a titled text.", {
      issues: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    });
  return parsed.data;
}

export function handleAddKnowledge(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const change = takeAgentChange(deps.api, request);
    if (!change.ok) return busyResponse(headers, change.retryAfterMs);
    const input = await knowledgeInput(request);
    try {
      const row = await addAgentKnowledge(app, session, agent.id, input, deps.knowledge());
      return json(knowledgeView(row), 201, headers);
    } catch (error) {
      if (error instanceof AgentKnowledgeLimitError)
        throw new AgentApiError(
          "agent_limit",
          `An agent can have at most ${String(error.limit)} knowledge sources. Remove one first.`,
        );
      throw error;
    }
  });
}

export function handleDeleteKnowledge(
  request: Request,
  ref: string,
  knowledgeId: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    if (!(await removeAgentKnowledge(app, session, agent.id, knowledgeId)))
      throw new AgentApiError("not_found", "That knowledge source does not exist.");
    return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } });
  });
}

function memoryView(row: Awaited<ReturnType<typeof listAgentMemories>>[number]) {
  return {
    id: row.id,
    scope: row.scope,
    visitor: row.visitorKey === null ? null : row.visitorKey.slice(0, 8),
    fact: row.fact,
    sourceRunId: row.sourceRunId,
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

export function handleListMemory(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const rows = await listAgentMemories(app.db, session, agent.id, deps.api.now?.() ?? new Date());
    return json({ data: rows.map(memoryView) }, 200, headers);
  });
}

const MemoryEditSchema = z.strictObject({ fact: AgentMemoryFactTextSchema });

export function handleUpdateMemory(
  request: Request,
  ref: string,
  memoryId: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const edit = MemoryEditSchema.safeParse(await body(request, 8 * 1024));
    if (!edit.success)
      throw new AgentApiError("invalid_request", "A remembered fact is 3 to 200 characters.");
    const row = await updateAgentMemory(app.db, session, agent.id, memoryId, edit.data.fact);
    if (row === null) throw new AgentApiError("not_found", "That memory does not exist.");
    return json(memoryView(row), 200, headers);
  });
}

export function handleDeleteMemory(
  request: Request,
  ref: string,
  memoryId: string | null,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const deleted = await deleteAgentMemories(app.db, session, agent.id, memoryId);
    if (memoryId !== null && deleted === 0)
      throw new AgentApiError("not_found", "That memory does not exist.");
    return json({ deleted }, 200, headers);
  });
}

function keyView(row: Awaited<ReturnType<typeof listAgentApiKeys>>[number]) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

export function handleListKeys(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const rows = await listAgentApiKeys(app.db, session, agent.id);
    return json({ data: rows.map(keyView) }, 200, headers);
  });
}

const KeyRequestSchema = z.strictObject({ name: z.string().trim().min(1).max(80) });

export function handleCreateKey(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const change = takeAgentChange(deps.api, request);
    if (!change.ok) return busyResponse(headers, change.retryAfterMs);
    const named = KeyRequestSchema.safeParse(await body(request, 4 * 1024));
    if (!named.success)
      throw new AgentApiError("invalid_request", "Name the key in 1 to 80 characters.");
    try {
      const created = await createAgentApiKey(app.db, session, agent.id, named.data.name);
      return json({ key: created.key, ...keyView(created.listing) }, 201, headers);
    } catch (error) {
      if (error instanceof AgentApiKeyLimitError)
        throw new AgentApiError(
          "agent_limit",
          `An agent can have at most ${String(error.limit)} active keys. Revoke one first.`,
        );
      throw error;
    }
  });
}

export function handleRevokeKey(
  request: Request,
  ref: string,
  keyId: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "write", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    if (!(await revokeAgentApiKey(app.db, session, agent.id, keyId)))
      throw new AgentApiError("not_found", "That key does not exist or is already revoked.");
    return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } });
  });
}

const ActivityRow = z.object({
  id: z.uuid(),
  status: z.string(),
  channel: z.string().nullable(),
  message: z.string().nullable(),
  createdAt: z.union([z.date(), z.string()]).transform((value) => new Date(value)),
  finishedAt: z
    .union([z.date(), z.string(), z.null()])
    .transform((value) => (value === null ? null : new Date(value))),
  events: z.coerce.number().int(),
  totals: z
    .object({
      inputTokens: z.number().default(0),
      outputTokens: z.number().default(0),
      costMicroUsd: z.number().default(0),
    })
    .catch({ inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }),
});

export async function agentActivity(app: AppDatabase, session: GuestSession, agentId: string) {
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({
        id: runs.id,
        status: runs.status,
        channel: sql<
          string | null
        >`case when ${runs.input} ? 'check' then 'check' else ${runs.input}->>'channel' end`,
        message: sql<string | null>`left(${runs.input}->>'message', 160)`,
        createdAt: runs.createdAt,
        finishedAt: runs.finishedAt,
        events: sql<number>`(select count(*)::int from run_events e where e.run_id = runs.id)`,
        totals: runs.totals,
      })
      .from(runs)
      .where(
        and(
          eq(runs.workspaceId, session.workspaceId),
          eq(runs.mission, AGENT_MISSION_ID),
          sql`${runs.input}->>'agentId' = ${agentId}`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(50),
  );
  return rows.map((raw) => {
    const row = ActivityRow.parse(raw);
    return {
      runId: row.id,
      status: row.status,
      channel: row.channel ?? "chat",
      message: row.message ?? "",
      createdAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      events: row.events,
      tokens: row.totals.inputTokens + row.totals.outputTokens,
      costMicroUsd: row.totals.costMicroUsd,
    };
  });
}

export function handleAgentActivity(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    return json({ data: await agentActivity(app, session, agent.id) }, 200, headers);
  });
}

export function handleExportAgent(
  request: Request,
  ref: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  return studioGuarded(request, deps, "read", async ({ app, session, headers }) => {
    const agent = await readAgent(app, session, ref);
    const bundle = await exportAgentBundle(app, session, agent, deps.api.now?.() ?? new Date());
    return new Response(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        ...NO_STORE,
        ...headers,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${agent.slug}.agent.json"`,
      },
    });
  });
}

export function handleImportAgent(request: Request, deps: AgentStudioDeps): Promise<Response> {
  return studioGuarded(request, deps, "create", async ({ app, session, headers }) => {
    const change = takeAgentChange(deps.api, request);
    if (!change.ok) return busyResponse(headers, change.retryAfterMs);
    const imported = await importAgentBundle(
      app,
      session,
      await body(request, AGENT_BUNDLE_MAX_BYTES),
      deps,
    );
    return json(
      {
        id: imported.agent.id,
        slug: imported.agent.slug,
        version: imported.agent.version,
        notes: imported.notes,
      },
      201,
      headers,
    );
  });
}

export type AgentRunProgress =
  | { kind: "started"; runId: string }
  | { kind: "working"; text: string }
  | { kind: "waiting"; text: string }
  | { kind: "reply"; text: string; citations: { url: string; title: string }[] }
  | { kind: "failed"; message: string }
  | { kind: "timeout" }
  | { kind: "done" };

const FailedPayload = z.object({ error: z.object({ message: z.string() }) });

export function progressOfEvent(event: RunEvent): AgentRunProgress | null {
  if (event.type === "step.started") return { kind: "working", text: "Reading the message" };
  if (event.type === "tool.called")
    return { kind: "working", text: `Calling ${event.payload.tool}` };
  if (event.type === "approval.requested")
    return { kind: "waiting", text: "Waiting for the owner to approve a change." };
  if (event.type === "artifact.created" && event.payload.kind === AGENT_REPLY_KIND) {
    const reply = AgentReplySchema.safeParse(event.payload.content);
    if (reply.success)
      return {
        kind: "reply",
        text: reply.data.text,
        citations: reply.data.citations.map((citation) => ({
          url: citation.url.startsWith("https://") ? citation.url : "",
          title: citation.title,
        })),
      };
  }
  if (event.type === "run.failed") {
    const failed = FailedPayload.safeParse(event.payload);
    return {
      kind: "failed",
      message: failed.success ? failed.data.error.message : "The run failed.",
    };
  }
  if (event.type === "run.completed") return { kind: "done" };
  return null;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export async function* followAgentRun(
  app: AppDatabase,
  userId: string,
  runId: string,
  options: { pollMs?: number; maxMs?: number; signal?: AbortSignal; now?: () => number } = {},
): AsyncGenerator<AgentRunProgress> {
  const now = options.now ?? Date.now;
  const deadline = now() + (options.maxMs ?? 110_000);
  let after = 0;
  while (options.signal?.aborted !== true) {
    const events = await readEvents(app, userId, runId, after);
    for (const event of events) {
      after = Math.max(after, event.seq);
      const progress = progressOfEvent(event);
      if (progress === null) continue;
      yield progress;
      if (progress.kind === "failed" || progress.kind === "done") return;
    }
    if (now() >= deadline) {
      yield { kind: "timeout" };
      return;
    }
    await sleep(options.pollMs ?? 400, options.signal);
  }
}

const EmbedMessageSchema = RunAgentRequestSchema.extend({
  visitor: z.string().regex(AGENT_VISITOR_PATTERN).optional(),
});

function sseFrame(progress: AgentRunProgress): string {
  return `event: ${progress.kind}\ndata: ${JSON.stringify(progress)}\n\n`;
}

export interface PublicAgentView {
  id: string;
  name: string;
  description: string;
}

export async function publicAgentView(
  app: AppDatabase,
  agentId: string,
): Promise<PublicAgentView | null> {
  const identity = await resolvePublicAgent(app.db, agentId);
  if (identity === null) return null;
  const session = { userId: identity.userId, workspaceId: identity.workspaceId };
  const agent = await agentStore(app, session).get(identity.agentId);
  if (agent === null || !isSharedPublicly(agent.spec)) return null;
  return { id: agent.id, name: agent.spec.name, description: agent.spec.description };
}

export type EmbedAvailability =
  | { kind: "public"; view: PublicAgentView }
  | { kind: "private"; agentId: string }
  | { kind: "unavailable" };

export async function embedAvailability(
  app: AppDatabase,
  agentId: string,
  viewer: GuestSession | null,
): Promise<EmbedAvailability> {
  const view = await publicAgentView(app, agentId);
  if (view !== null) return { kind: "public", view };
  if (viewer === null) return { kind: "unavailable" };
  const own = await agentStore(app, viewer).get(agentId);
  return own?.workspaceId === viewer.workspaceId && own.status === "active"
    ? { kind: "private", agentId: own.id }
    : { kind: "unavailable" };
}

export async function handleEmbedMessage(
  request: Request,
  agentId: string,
  deps: AgentStudioDeps,
): Promise<Response> {
  if (!agentEmbedEnabled(deps)) return apiError(404, "not_found", "This agent is not shared.");
  if (!isSameOrigin(request))
    return apiError(403, "forbidden_origin", "Send messages from the agent's embed frame.");
  try {
    const app = await deps.api.app();
    const identity = await resolvePublicAgent(app.db, agentId);
    if (identity === null) return apiError(404, "not_found", "This agent is not shared.");
    const network = deps.api.ipLimiter.take(`embed:${agentId}:${clientIp(request)}`);
    if (!network.ok) return busyResponse({}, network.retryAfterMs);
    const parsed = EmbedMessageSchema.safeParse(await body(request, AGENT_RUN_BODY_MAX_BYTES));
    if (!parsed.success)
      return apiError(400, "invalid_request", "Send a message of 1 to 8,000 characters.");
    const session = { userId: identity.userId, workspaceId: identity.workspaceId };
    const agent = await agentStore(app, session).get(identity.agentId);
    if (agent === null || !isSharedPublicly(agent.spec))
      return apiError(404, "not_found", "This agent is not shared.");
    const started = await startAgentRun(
      app,
      session,
      agent,
      {
        message: parsed.data.message,
        ...(parsed.data.contextId === undefined ? {} : { contextId: parsed.data.contextId }),
      },
      deps.api,
      {},
      {
        quota: "embed",
        origin: {
          channel: "embed",
          ...(parsed.data.visitor === undefined ? {} : { visitor: parsed.data.visitor }),
        },
      },
    );
    if (!started.ok) return started.response;
    const controller = new AbortController();
    const signal = AbortSignal.any([request.signal, controller.signal]);
    const encoder = new TextEncoder();
    const iterator = followAgentRun(app, identity.userId, started.runId, {
      ...deps.follow,
      signal,
    });
    const stream = new ReadableStream<Uint8Array>({
      start(sink) {
        sink.enqueue(encoder.encode(sseFrame({ kind: "started", runId: started.runId })));
      },
      async pull(sink) {
        try {
          const next = await iterator.next();
          if (next.done === true) {
            sink.close();
            return;
          }
          sink.enqueue(encoder.encode(sseFrame(next.value)));
        } catch {
          sink.enqueue(
            encoder.encode(sseFrame({ kind: "failed", message: "The answer stream failed." })),
          );
          sink.close();
        }
      },
      async cancel() {
        controller.abort();
        await iterator.return(undefined);
      },
    });
    return new Response(stream, { status: 200, headers: SSE_HEADERS });
  } catch (error) {
    if (error instanceof AgentApiError) return apiError(error.status, error.code, error.message);
    console.error("embed message failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The message could not be sent.");
  }
}
