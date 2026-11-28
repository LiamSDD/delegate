import { sql } from "drizzle-orm";
import {
  check,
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
