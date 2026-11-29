import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { admins, currentUserId, definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { runs } from "./runs";
import { users, workspaces } from "./tenancy";

export const CUSTOM_AGENT_STATUSES = ["active", "archived"] as const;
export type CustomAgentStatus = (typeof CUSTOM_AGENT_STATUSES)[number];

export const customAgents = pgTable(
  "custom_agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    spec: jsonb("spec").$type<Record<string, unknown>>().notNull(),
    specHash: text("spec_hash").notNull(),
    version: integer("version").notNull().default(1),
    status: text("status").$type<CustomAgentStatus>().notNull().default("active"),
    webhookTokenPrefix: text("webhook_token_prefix"),
    webhookTokenSha256: text("webhook_token_sha256"),
    lastScheduledAt: timestamp("last_scheduled_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("custom_agents_workspace_slug_unique").on(t.workspaceId, t.slug),
    unique("custom_agents_id_workspace_unique").on(t.id, t.workspaceId),
    uniqueIndex("custom_agents_webhook_prefix_unique")
      .on(t.webhookTokenPrefix)
      .where(sql`${t.webhookTokenPrefix} is not null`),
    index("custom_agents_workspace_idx").on(t.workspaceId, t.updatedAt),
    check("custom_agents_slug_format", sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{0,47}$'`),
    check("custom_agents_slug_matches_spec", sql`${t.slug} = ${t.spec}->>'slug'`),
    check("custom_agents_status", sql`${t.status} in ('active', 'archived')`),
    check("custom_agents_version_positive", sql`${t.version} > 0`),
    check("custom_agents_spec_hash_format", sql`${t.specHash} ~ '^[0-9a-f]{64}$'`),
    check("custom_agents_spec_size", sql`octet_length(${t.spec}::text) <= 262144`),
    check(
      "custom_agents_webhook_token_pair",
      sql`(${t.webhookTokenPrefix} is null) = (${t.webhookTokenSha256} is null)`,
    ),
    check(
      "custom_agents_webhook_prefix_format",
      sql`${t.webhookTokenPrefix} is null or ${t.webhookTokenPrefix} ~ '^dlgtr_[A-Za-z0-9_-]{8}$'`,
    ),
    check(
      "custom_agents_webhook_hash_format",
      sql`${t.webhookTokenSha256} is null or ${t.webhookTokenSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    ...tenantPolicies("custom_agents", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: admins,
    }),
    ...definerPolicies("custom_agents", ["select", "update", "delete"]),
  ],
).enableRLS();

export const AGENT_KNOWLEDGE_KINDS = ["file", "url", "text"] as const;
export type AgentKnowledgeKindName = (typeof AGENT_KNOWLEDGE_KINDS)[number];
export const AGENT_KNOWLEDGE_STATUSES = ["indexed", "failed"] as const;
export type AgentKnowledgeStatus = (typeof AGENT_KNOWLEDGE_STATUSES)[number];
export const AGENT_KNOWLEDGE_TEXT_MAX_CHARS = 400_000;

export const agentKnowledge = pgTable(
  "agent_knowledge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull(),
    kind: text("kind").$type<AgentKnowledgeKindName>().notNull(),
    title: text("title").notNull(),
    mediaType: text("media_type"),
    sourceUrl: text("source_url"),
    bytes: integer("bytes").notNull().default(0),
    status: text("status").$type<AgentKnowledgeStatus>().notNull(),
    chunkCount: integer("chunk_count").notNull().default(0),
    flaggedCount: integer("flagged_count").notNull().default(0),
    error: text("error"),
    text: text("text").notNull().default(""),
    documentUrl: text("document_url"),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "agent_knowledge_agent_fk",
      columns: [t.agentId, t.workspaceId],
      foreignColumns: [customAgents.id, customAgents.workspaceId],
    }).onDelete("cascade"),
    index("agent_knowledge_agent_idx").on(t.agentId, t.createdAt),
    check("agent_knowledge_kind", sql`${t.kind} in ('file', 'url', 'text')`),
    check("agent_knowledge_status", sql`${t.status} in ('indexed', 'failed')`),
    check("agent_knowledge_title_length", sql`char_length(${t.title}) between 1 and 200`),
    check("agent_knowledge_text_size", sql`char_length(${t.text}) <= 400000`),
    check(
      "agent_knowledge_error_length",
      sql`${t.error} is null or char_length(${t.error}) <= 500`,
    ),
    check(
      "agent_knowledge_counts",
      sql`${t.chunkCount} >= 0 and ${t.flaggedCount} >= 0 and ${t.bytes} >= 0`,
    ),
    ...tenantPolicies("agent_knowledge", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: operators,
    }),
  ],
).enableRLS();

export const AGENT_MEMORY_SCOPE_NAMES = ["visitor", "global"] as const;
export type AgentMemoryScopeName = (typeof AGENT_MEMORY_SCOPE_NAMES)[number];

export const agentMemories = pgTable(
  "agent_memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull(),
    scope: text("scope").$type<AgentMemoryScopeName>().notNull(),
    visitorKey: text("visitor_key"),
    fact: text("fact").notNull(),
    sourceRunId: uuid("source_run_id").references(() => runs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      name: "agent_memories_agent_fk",
      columns: [t.agentId, t.workspaceId],
      foreignColumns: [customAgents.id, customAgents.workspaceId],
    }).onDelete("cascade"),
    index("agent_memories_lookup_idx").on(t.agentId, t.scope, t.visitorKey, t.updatedAt),
    check("agent_memories_scope", sql`${t.scope} in ('visitor', 'global')`),
    check(
      "agent_memories_visitor_pair",
      sql`(${t.scope} = 'visitor') = (${t.visitorKey} is not null)`,
    ),
    check(
      "agent_memories_visitor_format",
      sql`${t.visitorKey} is null or ${t.visitorKey} ~ '^[0-9a-f]{64}$'`,
    ),
    check("agent_memories_fact_length", sql`char_length(${t.fact}) between 3 and 200`),
    ...tenantPolicies("agent_memories", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: operators,
    }),
  ],
).enableRLS();

export const agentApiKeys = pgTable(
  "agent_api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    keySha256: text("key_sha256").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .default(currentUserId)
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "agent_api_keys_agent_fk",
      columns: [t.agentId, t.workspaceId],
      foreignColumns: [customAgents.id, customAgents.workspaceId],
    }).onDelete("cascade"),
    uniqueIndex("agent_api_keys_prefix_unique").on(t.prefix),
    index("agent_api_keys_agent_idx").on(t.agentId, t.createdAt),
    check("agent_api_keys_name_length", sql`char_length(${t.name}) between 1 and 80`),
    check("agent_api_keys_prefix_format", sql`${t.prefix} ~ '^dlgak_[A-Za-z0-9_-]{8}$'`),
    check("agent_api_keys_hash_format", sql`${t.keySha256} ~ '^[0-9a-f]{64}$'`),
    ...tenantPolicies(
      "agent_api_keys",
      t.workspaceId,
      { select: readers, insert: operators, update: operators, delete: admins },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("agent_api_keys", ["select", "update"]),
  ],
).enableRLS();
