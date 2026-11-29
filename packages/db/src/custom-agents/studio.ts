import { createHash, randomBytes } from "node:crypto";

import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";
import { hashApiToken } from "../connections";
import { fullTextQuery } from "../knowledge-store";
import {
  agentApiKeys,
  agentKnowledge,
  agentMemories,
  type AgentKnowledgeKindName,
  type AgentKnowledgeStatus,
  type AgentMemoryScopeName,
  documents,
} from "../schema";
import { type AgentTenant } from "./index";

export const AGENT_API_KEY_PREFIX = "dlgak_";
export const AGENT_API_KEY_LOOKUP_CHARS = 14;
export const MAX_AGENT_API_KEYS = 5;
export const MAX_AGENT_KNOWLEDGE = 40;
export const MAX_AGENT_MEMORIES_PER_SCOPE = 200;
const AGENT_API_KEY_PATTERN = /^dlgak_[A-Za-z0-9_-]{43}$/;

export interface AgentKnowledgeRow {
  id: string;
  agentId: string;
  kind: AgentKnowledgeKindName;
  title: string;
  mediaType: string | null;
  sourceUrl: string | null;
  bytes: number;
  status: AgentKnowledgeStatus;
  chunkCount: number;
  flaggedCount: number;
  error: string | null;
  documentUrl: string | null;
  createdAt: Date;
}

export interface AgentKnowledgeDraft {
  kind: AgentKnowledgeKindName;
  title: string;
  mediaType: string | null;
  sourceUrl: string | null;
  bytes: number;
  status: AgentKnowledgeStatus;
  chunkCount: number;
  flaggedCount: number;
  error: string | null;
  text: string;
  documentUrl: string | null;
}

export class AgentKnowledgeLimitError extends Error {
  override readonly name = "AgentKnowledgeLimitError";
  constructor(readonly limit: number) {
    super(`An agent can have at most ${String(limit)} knowledge sources`);
  }
}

const knowledgeColumns = {
  id: agentKnowledge.id,
  agentId: agentKnowledge.agentId,
  kind: agentKnowledge.kind,
  title: agentKnowledge.title,
  mediaType: agentKnowledge.mediaType,
  sourceUrl: agentKnowledge.sourceUrl,
  bytes: agentKnowledge.bytes,
  status: agentKnowledge.status,
  chunkCount: agentKnowledge.chunkCount,
  flaggedCount: agentKnowledge.flaggedCount,
  error: agentKnowledge.error,
  documentUrl: agentKnowledge.documentUrl,
  createdAt: agentKnowledge.createdAt,
};

export function newAgentKnowledgeId(): string {
  return crypto.randomUUID();
}

export async function listAgentKnowledge(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
): Promise<AgentKnowledgeRow[]> {
  const id = z.uuid().parse(agentId);
  return withTenant(db, tenant.userId, (tx) =>
    tx
      .select(knowledgeColumns)
      .from(agentKnowledge)
      .where(
        and(eq(agentKnowledge.workspaceId, tenant.workspaceId), eq(agentKnowledge.agentId, id)),
      )
      .orderBy(asc(agentKnowledge.createdAt)),
  );
}

export async function agentKnowledgeTexts(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
): Promise<(AgentKnowledgeRow & { text: string })[]> {
  const id = z.uuid().parse(agentId);
  return withTenant(db, tenant.userId, (tx) =>
    tx
      .select({ ...knowledgeColumns, text: agentKnowledge.text })
      .from(agentKnowledge)
      .where(
        and(
          eq(agentKnowledge.workspaceId, tenant.workspaceId),
          eq(agentKnowledge.agentId, id),
          eq(agentKnowledge.status, "indexed"),
        ),
      )
      .orderBy(asc(agentKnowledge.createdAt)),
  );
}

export async function insertAgentKnowledge(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  id: string,
  draft: AgentKnowledgeDraft,
): Promise<AgentKnowledgeRow> {
  const agent = z.uuid().parse(agentId);
  return withTenant(db, tenant.userId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agent_knowledge:${agent}`}))`);
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(agentKnowledge)
      .where(
        and(eq(agentKnowledge.workspaceId, tenant.workspaceId), eq(agentKnowledge.agentId, agent)),
      );
    if ((count?.count ?? 0) >= MAX_AGENT_KNOWLEDGE)
      throw new AgentKnowledgeLimitError(MAX_AGENT_KNOWLEDGE);
    const [row] = await tx
      .insert(agentKnowledge)
      .values({
        id: z.uuid().parse(id),
        workspaceId: tenant.workspaceId,
        agentId: agent,
        kind: draft.kind,
        title: draft.title.slice(0, 200),
        mediaType: draft.mediaType,
        sourceUrl: draft.sourceUrl,
        bytes: draft.bytes,
        status: draft.status,
        chunkCount: draft.chunkCount,
        flaggedCount: draft.flaggedCount,
        error: draft.error === null ? null : draft.error.slice(0, 500),
        text: draft.text,
        documentUrl: draft.documentUrl,
      })
      .returning(knowledgeColumns);
    if (row === undefined) throw new Error("agent knowledge insert returned no row");
    return row;
  });
}

export async function deleteAgentKnowledge(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  knowledgeId: string,
  collection: string,
): Promise<boolean> {
  const agent = z.uuid().parse(agentId);
  const id = z.uuid().safeParse(knowledgeId);
  if (!id.success) return false;
  return withTenant(db, tenant.userId, async (tx) => {
    const [row] = await tx
      .delete(agentKnowledge)
      .where(
        and(
          eq(agentKnowledge.workspaceId, tenant.workspaceId),
          eq(agentKnowledge.agentId, agent),
          eq(agentKnowledge.id, id.data),
        ),
      )
      .returning({ documentUrl: agentKnowledge.documentUrl });
    if (row === undefined) return false;
    if (row.documentUrl !== null)
      await tx
        .delete(documents)
        .where(
          and(
            eq(documents.workspaceId, tenant.workspaceId),
            eq(documents.collection, collection),
            eq(documents.sourceUrl, row.documentUrl),
          ),
        );
    return true;
  });
}

export function agentVisitorKey(agentId: string, visitor: string): string {
  return createHash("sha256").update(`${agentId}:${visitor}`, "utf8").digest("hex");
}

export interface AgentMemoryRow {
  id: string;
  scope: AgentMemoryScopeName;
  visitorKey: string | null;
  fact: string;
  sourceRunId: string | null;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
}

const memoryColumns = {
  id: agentMemories.id,
  scope: agentMemories.scope,
  visitorKey: agentMemories.visitorKey,
  fact: agentMemories.fact,
  sourceRunId: agentMemories.sourceRunId,
  createdAt: agentMemories.createdAt,
  updatedAt: agentMemories.updatedAt,
  expiresAt: agentMemories.expiresAt,
};

export async function recallAgentMemories(
  db: Database,
  tenant: AgentTenant,
  request: {
    agentId: string;
    visitorKey: string | null;
    includeVisitor: boolean;
    includeGlobal: boolean;
    limit: number;
    now: Date;
    query?: string | undefined;
  },
): Promise<AgentMemoryRow[]> {
  const agent = z.uuid().parse(request.agentId);
  const terms = request.query === undefined ? undefined : fullTextQuery(request.query);
  const rank =
    terms === undefined
      ? sql<number>`0`
      : sql<number>`ts_rank(to_tsvector('english', ${agentMemories.fact}), to_tsquery('english', ${terms}))`;
  const scopes = [
    ...(request.includeVisitor && request.visitorKey !== null
      ? [and(eq(agentMemories.scope, "visitor"), eq(agentMemories.visitorKey, request.visitorKey))]
      : []),
    ...(request.includeGlobal ? [eq(agentMemories.scope, "global")] : []),
  ];
  if (scopes.length === 0) return [];
  return withTenant(db, tenant.userId, (tx) =>
    tx
      .select(memoryColumns)
      .from(agentMemories)
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          gt(agentMemories.expiresAt, request.now),
          or(...scopes),
        ),
      )
      .orderBy(
        sql`(${rank} > 0) desc`,
        sql`(${agentMemories.scope} = 'visitor') desc`,
        sql`${rank} desc`,
        desc(agentMemories.updatedAt),
      )
      .limit(Math.max(1, Math.min(request.limit, 50))),
  );
}

export async function rememberAgentFacts(
  db: Database,
  tenant: AgentTenant,
  request: {
    agentId: string;
    visitorKey: string | null;
    runId: string | null;
    retentionDays: number;
    facts: readonly { scope: AgentMemoryScopeName; text: string }[];
    now: Date;
  },
): Promise<number> {
  const agent = z.uuid().parse(request.agentId);
  const expiresAt = new Date(request.now.getTime() + request.retentionDays * 86_400_000);
  const rows = request.facts.flatMap((fact) => {
    const text = fact.text.trim().slice(0, 200);
    if (text.length < 3) return [];
    if (fact.scope === "visitor" && request.visitorKey === null) return [];
    return [
      {
        workspaceId: tenant.workspaceId,
        agentId: agent,
        scope: fact.scope,
        visitorKey: fact.scope === "visitor" ? request.visitorKey : null,
        fact: text,
        sourceRunId:
          request.runId === null ? null : (z.uuid().safeParse(request.runId).data ?? null),
        expiresAt,
      },
    ];
  });
  if (rows.length === 0) return 0;
  return withTenant(db, tenant.userId, async (tx) => {
    await tx
      .delete(agentMemories)
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          lte(agentMemories.expiresAt, request.now),
        ),
      );
    const inserted = await tx
      .insert(agentMemories)
      .values(rows)
      .returning({ id: agentMemories.id });
    const overflow = await tx
      .select({ id: agentMemories.id })
      .from(agentMemories)
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          request.visitorKey === null
            ? eq(agentMemories.scope, "global")
            : or(
                eq(agentMemories.scope, "global"),
                eq(agentMemories.visitorKey, request.visitorKey),
              ),
        ),
      )
      .orderBy(desc(agentMemories.updatedAt))
      .offset(MAX_AGENT_MEMORIES_PER_SCOPE * 2);
    if (overflow.length > 0)
      await tx.delete(agentMemories).where(
        inArray(
          agentMemories.id,
          overflow.map((row) => row.id),
        ),
      );
    return inserted.length;
  });
}

export async function listAgentMemories(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  now: Date,
): Promise<AgentMemoryRow[]> {
  const agent = z.uuid().parse(agentId);
  return withTenant(db, tenant.userId, (tx) =>
    tx
      .select(memoryColumns)
      .from(agentMemories)
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          gt(agentMemories.expiresAt, now),
        ),
      )
      .orderBy(desc(agentMemories.updatedAt))
      .limit(500),
  );
}

export async function updateAgentMemory(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  memoryId: string,
  fact: string,
): Promise<AgentMemoryRow | null> {
  const agent = z.uuid().parse(agentId);
  const id = z.uuid().safeParse(memoryId);
  if (!id.success) return null;
  const [row] = await withTenant(db, tenant.userId, (tx) =>
    tx
      .update(agentMemories)
      .set({ fact: fact.trim().slice(0, 200), updatedAt: sql`now()` })
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          eq(agentMemories.id, id.data),
        ),
      )
      .returning(memoryColumns),
  );
  return row ?? null;
}

export async function deleteAgentMemories(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  memoryId: string | null,
): Promise<number> {
  const agent = z.uuid().parse(agentId);
  const id = memoryId === null ? null : z.uuid().safeParse(memoryId);
  if (id !== null && !id.success) return 0;
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx
      .delete(agentMemories)
      .where(
        and(
          eq(agentMemories.workspaceId, tenant.workspaceId),
          eq(agentMemories.agentId, agent),
          ...(id === null ? [] : [eq(agentMemories.id, id.data)]),
        ),
      )
      .returning({ id: agentMemories.id }),
  );
  return rows.length;
}

export interface AgentApiKeyListing {
  id: string;
  name: string;
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export class AgentApiKeyLimitError extends Error {
  override readonly name = "AgentApiKeyLimitError";
  constructor(readonly limit: number) {
    super(`An agent can have at most ${String(limit)} active API keys`);
  }
}

const keyColumns = {
  id: agentApiKeys.id,
  name: agentApiKeys.name,
  prefix: agentApiKeys.prefix,
  createdAt: agentApiKeys.createdAt,
  lastUsedAt: agentApiKeys.lastUsedAt,
  revokedAt: agentApiKeys.revokedAt,
};

export function isWellFormedAgentApiKey(token: string): boolean {
  return AGENT_API_KEY_PATTERN.test(token);
}

export async function createAgentApiKey(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  name: string,
  random: (size: number) => Buffer = randomBytes,
): Promise<{ key: string; listing: AgentApiKeyListing }> {
  const agent = z.uuid().parse(agentId);
  const key = `${AGENT_API_KEY_PREFIX}${random(32).toString("base64url")}`;
  if (!isWellFormedAgentApiKey(key)) throw new Error("minted a malformed agent API key");
  return withTenant(db, tenant.userId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agent_api_keys:${agent}`}))`);
    const active = await tx
      .select({ id: agentApiKeys.id })
      .from(agentApiKeys)
      .where(
        and(
          eq(agentApiKeys.workspaceId, tenant.workspaceId),
          eq(agentApiKeys.agentId, agent),
          isNull(agentApiKeys.revokedAt),
        ),
      );
    if (active.length >= MAX_AGENT_API_KEYS) throw new AgentApiKeyLimitError(MAX_AGENT_API_KEYS);
    const [row] = await tx
      .insert(agentApiKeys)
      .values({
        workspaceId: tenant.workspaceId,
        agentId: agent,
        name: name.trim().slice(0, 80),
        prefix: key.slice(0, AGENT_API_KEY_LOOKUP_CHARS),
        keySha256: hashApiToken(key),
        createdBy: tenant.userId,
      })
      .returning(keyColumns);
    if (row === undefined) throw new Error("agent API key insert returned no row");
    return { key, listing: row };
  });
}

export async function listAgentApiKeys(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
): Promise<AgentApiKeyListing[]> {
  const agent = z.uuid().parse(agentId);
  return withTenant(db, tenant.userId, (tx) =>
    tx
      .select(keyColumns)
      .from(agentApiKeys)
      .where(and(eq(agentApiKeys.workspaceId, tenant.workspaceId), eq(agentApiKeys.agentId, agent)))
      .orderBy(desc(agentApiKeys.createdAt)),
  );
}

export async function revokeAgentApiKey(
  db: Database,
  tenant: AgentTenant,
  agentId: string,
  keyId: string,
): Promise<boolean> {
  const agent = z.uuid().parse(agentId);
  const id = z.uuid().safeParse(keyId);
  if (!id.success) return false;
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx
      .update(agentApiKeys)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(agentApiKeys.workspaceId, tenant.workspaceId),
          eq(agentApiKeys.agentId, agent),
          eq(agentApiKeys.id, id.data),
          isNull(agentApiKeys.revokedAt),
        ),
      )
      .returning({ id: agentApiKeys.id }),
  );
  return rows.length > 0;
}

export interface AgentKeyIdentity {
  keyId: string;
  agentId: string;
  workspaceId: string;
  userId: string;
}

const KeyIdentityRow = z.object({
  key_id: z.uuid(),
  agent_id: z.uuid(),
  workspace_id: z.uuid(),
  user_id: z.uuid(),
});

export async function resolveAgentApiKey(
  db: Database,
  key: string,
): Promise<AgentKeyIdentity | null> {
  if (!isWellFormedAgentApiKey(key)) return null;
  const prefix = key.slice(0, AGENT_API_KEY_LOOKUP_CHARS);
  const sha = hashApiToken(key);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select key_id, agent_id, workspace_id, user_id from resolve_agent_api_key(${prefix}, ${sha})`,
    );
    const [row] = z.object({ rows: z.array(KeyIdentityRow) }).parse(result).rows;
    if (row === undefined) return null;
    return {
      keyId: row.key_id,
      agentId: row.agent_id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
    };
  });
}

export interface PublicAgentIdentity {
  agentId: string;
  workspaceId: string;
  userId: string;
}

const PublicAgentRow = z.object({
  agent_id: z.uuid(),
  workspace_id: z.uuid(),
  user_id: z.uuid(),
});

export async function resolvePublicAgent(
  db: Database,
  agentId: string,
): Promise<PublicAgentIdentity | null> {
  const id = z.uuid().safeParse(agentId);
  if (!id.success) return null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select agent_id, workspace_id, user_id from resolve_public_agent(${id.data}::uuid)`,
    );
    const [row] = z.object({ rows: z.array(PublicAgentRow) }).parse(result).rows;
    if (row === undefined) return null;
    return { agentId: row.agent_id, workspaceId: row.workspace_id, userId: row.user_id };
  });
}
