import { randomBytes } from "node:crypto";

import {
  AgentSpecSchema,
  AgentTriggerSchema,
  latestScheduledFire,
  type AgentSpec,
} from "@delegate/runtime";
import { agentSpecHash } from "@delegate/runtime/server";
import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";
import { hashApiToken } from "../connections";
import { customAgents, type CustomAgentStatus } from "../schema";

export const AGENT_WEBHOOK_TOKEN_PREFIX = "dlgtr_";
export const AGENT_WEBHOOK_TOKEN_LOOKUP_CHARS = 14;
export const MAX_ACTIVE_CUSTOM_AGENTS = 25;
const AGENT_WEBHOOK_TOKEN_PATTERN = /^dlgtr_[A-Za-z0-9_-]{43}$/;

export interface AgentTenant {
  userId: string;
  workspaceId: string;
}

export interface CustomAgent {
  id: string;
  workspaceId: string;
  slug: string;
  spec: AgentSpec;
  specHash: string;
  version: number;
  status: CustomAgentStatus;
  webhookTokenPrefix: string | null;
  lastScheduledAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentWebhookIdentity {
  agentId: string;
  workspaceId: string;
  userId: string;
}

export interface DueScheduledAgent {
  agentId: string;
  workspaceId: string;
  createdBy: string | null;
  fireAt: Date;
}

export class AgentNotFoundError extends Error {
  override readonly name = "AgentNotFoundError";
  constructor(readonly agent: string) {
    super(`Agent ${agent} was not found in this workspace`);
  }
}

export class AgentSlugTakenError extends Error {
  override readonly name = "AgentSlugTakenError";
  constructor(readonly slug: string) {
    super(`Another agent in this workspace already uses the name ${slug}`);
  }
}

export class AgentLimitError extends Error {
  override readonly name = "AgentLimitError";
  constructor(readonly limit: number) {
    super(`A workspace can have at most ${String(limit)} active agents`);
  }
}

export class AgentVersionConflictError extends Error {
  override readonly name = "AgentVersionConflictError";
  constructor(
    readonly agentId: string,
    readonly expectedVersion: number,
    readonly currentVersion: number,
  ) {
    super(
      `Agent ${agentId} is at version ${String(currentVersion)}, not ${String(expectedVersion)}`,
    );
  }
}

type AgentRow = typeof customAgents.$inferSelect;

function agentOf(row: AgentRow): CustomAgent {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    slug: row.slug,
    spec: AgentSpecSchema.parse(row.spec),
    specHash: row.specHash,
    version: row.version,
    status: row.status,
    webhookTokenPrefix: row.webhookTokenPrefix,
    lastScheduledAt: row.lastScheduledAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function messageOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

function isSlugTaken(error: unknown): boolean {
  return messageOf(error).includes("custom_agents_workspace_slug_unique");
}

function inWorkspace(tenant: AgentTenant, ...conditions: SQL[]): SQL | undefined {
  return and(eq(customAgents.workspaceId, tenant.workspaceId), ...conditions);
}

function storedSpec(spec: AgentSpec): { spec: AgentSpec; specHash: string } {
  const parsed = AgentSpecSchema.parse(spec);
  return { spec: parsed, specHash: agentSpecHash(parsed) };
}

export async function createCustomAgent(
  db: Database,
  tenant: AgentTenant,
  spec: AgentSpec,
): Promise<CustomAgent> {
  const stored = storedSpec(spec);
  return withTenant(db, tenant.userId, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`custom_agents:${tenant.workspaceId}`}))`,
    );
    const [active] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(customAgents)
      .where(inWorkspace(tenant, eq(customAgents.status, "active")));
    if ((active?.count ?? 0) >= MAX_ACTIVE_CUSTOM_AGENTS)
      throw new AgentLimitError(MAX_ACTIVE_CUSTOM_AGENTS);
    try {
      const [row] = await tx
        .insert(customAgents)
        .values({
          workspaceId: tenant.workspaceId,
          slug: stored.spec.slug,
          spec: stored.spec,
          specHash: stored.specHash,
        })
        .returning();
      if (row === undefined) throw new Error("custom agent insert returned no row");
      return agentOf(row);
    } catch (error) {
      if (isSlugTaken(error)) throw new AgentSlugTakenError(stored.spec.slug);
      throw error;
    }
  });
}

export async function updateCustomAgent(
  db: Database,
  tenant: AgentTenant,
  id: string,
  spec: AgentSpec,
  expectedVersion: number,
): Promise<CustomAgent> {
  const agentId = z.uuid().parse(id);
  const stored = storedSpec(spec);
  return withTenant(db, tenant.userId, async (tx) => {
    let row: AgentRow | undefined;
    try {
      [row] = await tx
        .update(customAgents)
        .set({
          slug: stored.spec.slug,
          spec: stored.spec,
          specHash: stored.specHash,
          version: sql`${customAgents.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          inWorkspace(
            tenant,
            eq(customAgents.id, agentId),
            eq(customAgents.status, "active"),
            eq(customAgents.version, expectedVersion),
          ),
        )
        .returning();
    } catch (error) {
      if (isSlugTaken(error)) throw new AgentSlugTakenError(stored.spec.slug);
      throw error;
    }
    if (row !== undefined) return agentOf(row);
    const [current] = await tx
      .select({ version: customAgents.version })
      .from(customAgents)
      .where(inWorkspace(tenant, eq(customAgents.id, agentId), eq(customAgents.status, "active")));
    if (current === undefined) throw new AgentNotFoundError(agentId);
    throw new AgentVersionConflictError(agentId, expectedVersion, current.version);
  });
}

export async function getCustomAgent(
  db: Database,
  tenant: AgentTenant,
  idOrSlug: string,
): Promise<CustomAgent | null> {
  const asId = z.uuid().safeParse(idOrSlug);
  const match = asId.success
    ? or(eq(customAgents.id, asId.data), eq(customAgents.slug, idOrSlug))
    : eq(customAgents.slug, idOrSlug);
  if (match === undefined) return null;
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx.select().from(customAgents).where(inWorkspace(tenant, match)),
  );
  const row = rows.find((candidate) => candidate.id === idOrSlug) ?? rows[0];
  return row === undefined ? null : agentOf(row);
}

export async function listCustomAgents(db: Database, tenant: AgentTenant): Promise<CustomAgent[]> {
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx
      .select()
      .from(customAgents)
      .where(inWorkspace(tenant, eq(customAgents.status, "active")))
      .orderBy(desc(customAgents.updatedAt), customAgents.slug),
  );
  return rows.map(agentOf);
}

export async function archiveCustomAgent(
  db: Database,
  tenant: AgentTenant,
  id: string,
): Promise<boolean> {
  const agentId = z.uuid().safeParse(id);
  if (!agentId.success) return false;
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx
      .update(customAgents)
      .set({
        status: "archived",
        webhookTokenPrefix: null,
        webhookTokenSha256: null,
        updatedAt: sql`now()`,
      })
      .where(
        inWorkspace(tenant, eq(customAgents.id, agentId.data), eq(customAgents.status, "active")),
      )
      .returning({ id: customAgents.id }),
  );
  return rows.length > 0;
}

export function isWellFormedAgentWebhookToken(token: string): boolean {
  return AGENT_WEBHOOK_TOKEN_PATTERN.test(token);
}

export async function rotateAgentWebhookToken(
  db: Database,
  tenant: AgentTenant,
  id: string,
  random: (size: number) => Buffer = randomBytes,
): Promise<string> {
  const agentId = z.uuid().parse(id);
  const token = `${AGENT_WEBHOOK_TOKEN_PREFIX}${random(32).toString("base64url")}`;
  if (!isWellFormedAgentWebhookToken(token)) throw new Error("minted a malformed webhook token");
  const rows = await withTenant(db, tenant.userId, (tx) =>
    tx
      .update(customAgents)
      .set({
        webhookTokenPrefix: token.slice(0, AGENT_WEBHOOK_TOKEN_LOOKUP_CHARS),
        webhookTokenSha256: hashApiToken(token),
        updatedAt: sql`now()`,
      })
      .where(inWorkspace(tenant, eq(customAgents.id, agentId), eq(customAgents.status, "active")))
      .returning({ id: customAgents.id }),
  );
  if (rows.length === 0) throw new AgentNotFoundError(agentId);
  return token;
}

const WebhookIdentityRow = z.object({
  agent_id: z.uuid(),
  workspace_id: z.uuid(),
  user_id: z.uuid(),
});

export async function resolveAgentWebhookToken(
  db: Database,
  token: string,
): Promise<AgentWebhookIdentity | null> {
  if (!isWellFormedAgentWebhookToken(token)) return null;
  const prefix = token.slice(0, AGENT_WEBHOOK_TOKEN_LOOKUP_CHARS);
  const sha = hashApiToken(token);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select agent_id, workspace_id, user_id from resolve_agent_webhook_token(${prefix}, ${sha})`,
    );
    const [row] = z.object({ rows: z.array(WebhookIdentityRow) }).parse(result).rows;
    if (row === undefined) return null;
    return { agentId: row.agent_id, workspaceId: row.workspace_id, userId: row.user_id };
  });
}

const timestamp = z.union([z.date(), z.string()]).transform((value) => new Date(value));

const CandidateRow = z.object({
  agent_id: z.uuid(),
  workspace_id: z.uuid(),
  created_by: z.uuid().nullable(),
  triggers: z.array(z.unknown()),
  last_scheduled_at: timestamp.nullable(),
  created_at: timestamp,
});

function latestFireOf(triggers: readonly unknown[], now: Date): Date | null {
  let latest: Date | null = null;
  for (const raw of triggers) {
    const trigger = AgentTriggerSchema.safeParse(raw);
    if (!trigger.success || trigger.data.kind !== "schedule") continue;
    const fire = latestScheduledFire(trigger.data, now);
    if (latest === null || fire.getTime() > latest.getTime()) latest = fire;
  }
  return latest;
}

export async function dueScheduledAgents(db: Database, now: Date): Promise<DueScheduledAgent[]> {
  const candidates = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select agent_id, workspace_id, created_by, triggers, last_scheduled_at, created_at
          from scheduled_agent_candidates()`,
    );
    return z.object({ rows: z.array(CandidateRow) }).parse(result).rows;
  });
  const due: DueScheduledAgent[] = [];
  for (const candidate of candidates) {
    const fireAt = latestFireOf(candidate.triggers, now);
    if (fireAt === null) continue;
    const since = candidate.last_scheduled_at ?? candidate.created_at;
    if (fireAt.getTime() <= since.getTime()) continue;
    due.push({
      agentId: candidate.agent_id,
      workspaceId: candidate.workspace_id,
      createdBy: candidate.created_by,
      fireAt,
    });
  }
  return due;
}

export async function claimScheduledAgent(
  db: Database,
  agentId: string,
  fireAt: Date,
  now: Date,
): Promise<boolean> {
  const id = z.uuid().parse(agentId);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const result = await tx.execute(
      sql`select claim_scheduled_agent(${id}::uuid, ${fireAt.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz) as claimed`,
    );
    const [row] = z
      .object({ rows: z.array(z.object({ claimed: z.boolean() })) })
      .parse(result).rows;
    return row?.claimed === true;
  });
}
export * from "./studio";
