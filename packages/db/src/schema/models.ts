import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { admins, currentUserId, definerPolicies, readers, tenantPolicies } from "./rls";
import { users, workspaces } from "./tenancy";

export const MODEL_CREDENTIAL_STATUSES = [
  "valid",
  "invalid",
  "no_credit",
  "needs_field",
  "unreachable",
] as const;
export type ModelCredentialStatus = (typeof MODEL_CREDENTIAL_STATUSES)[number];

export const MODEL_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ModelEffortLevel = (typeof MODEL_EFFORT_LEVELS)[number];

export const modelCredentials = pgTable(
  "model_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    label: text("label").notNull(),
    ciphertext: text("ciphertext").notNull(),
    fieldNames: text("field_names").array().notNull(),
    keyTail: text("key_tail").notNull(),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastStatus: text("last_status").$type<ModelCredentialStatus>(),
  },
  (t) => [
    ...tenantPolicies("model_credentials", t.workspaceId, {
      select: readers,
      insert: admins,
      update: admins,
      delete: admins,
    }),
    ...definerPolicies("model_credentials", ["select", "delete"]),
  ],
).enableRLS();

export const modelRoleAssignments = pgTable(
  "model_role_assignments",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role").$type<"planner" | "worker" | "fast">().notNull(),
    position: integer("position").notNull(),
    credentialId: uuid("credential_id")
      .notNull()
      .references(() => modelCredentials.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    contextWindow: integer("context_window"),
    supportsTools: boolean("supports_tools").notNull().default(true),
    effort: text("effort").$type<ModelEffortLevel>(),
  },
  (t) => [
    primaryKey({ name: "model_role_assignments_pk", columns: [t.workspaceId, t.role, t.position] }),
    ...tenantPolicies("model_role_assignments", t.workspaceId, {
      select: readers,
      insert: admins,
      update: admins,
      delete: admins,
    }),
  ],
).enableRLS();

export const modelSettings = pgTable(
  "model_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    fallbackToFree: boolean("fallback_to_free").notNull().default(false),
    useFreeModels: boolean("use_free_models").notNull().default(false),
    runCapMicroUsd: bigint("run_cap_micro_usd", { mode: "number" }).notNull().default(2_000_000),
    monthCapMicroUsd: bigint("month_cap_micro_usd", { mode: "number" })
      .notNull()
      .default(20_000_000),
    unpricedTokenCap: integer("unpriced_token_cap").notNull().default(300_000),
  },
  (t) => [
    ...tenantPolicies("model_settings", t.workspaceId, {
      select: readers,
      insert: admins,
      update: admins,
      delete: admins,
    }),
  ],
).enableRLS();

export const modelSpend = pgTable(
  "model_spend",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    month: date("month").notNull(),
    microUsd: bigint("micro_usd", { mode: "number" }).notNull().default(0),
    tokens: bigint("tokens", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    primaryKey({ name: "model_spend_pk", columns: [t.workspaceId, t.month] }),
    ...tenantPolicies("model_spend", t.workspaceId, { select: readers }),
  ],
).enableRLS();

export const modelSpendRuns = pgTable(
  "model_spend_runs",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    runId: uuid("run_id").primaryKey(),
    month: date("month").notNull(),
    microUsd: bigint("micro_usd", { mode: "number" }).notNull(),
    tokens: bigint("tokens", { mode: "number" }).notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [...tenantPolicies("model_spend_runs", t.workspaceId, { select: readers })],
).enableRLS();

export const recordModelSpendSql = (
  workspaceId: string,
  month: string,
  microUsd: number,
  tokens: number,
  runId: string | null = null,
) =>
  sql`select record_model_spend(${workspaceId}::uuid, ${month}::date, ${microUsd}::bigint, ${tokens}::bigint, ${runId}::uuid) as total`;
