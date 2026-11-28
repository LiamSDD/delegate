import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { runs } from "./runs";
import { workspaces } from "./tenancy";

export const BUILD_QUEUE_STATUSES = [
  "queued",
  "claimed",
  "started",
  "verified",
  "partial",
  "failed",
  "expired",
] as const;
export type BuildQueueStatusValue = (typeof BUILD_QUEUE_STATUSES)[number];

const statusList = sql.raw(BUILD_QUEUE_STATUSES.map((status) => `'${status}'`).join(", "));

export const buildBatchItems = pgTable(
  "build_batch_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    batchRunId: uuid("batch_run_id").notNull(),
    itemKey: text("item_key").notNull(),
    status: text("status").$type<BuildQueueStatusValue>().notNull().default("queued"),
    position: integer("position").notNull(),
    childRunId: uuid("child_run_id"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("build_batch_items_batch_key_unique").on(t.batchRunId, t.itemKey),
    unique("build_batch_items_batch_position_unique").on(t.batchRunId, t.position),
    foreignKey({
      name: "build_batch_items_run_fk",
      columns: [t.batchRunId, t.workspaceId],
      foreignColumns: [runs.id, runs.workspaceId],
    }).onDelete("cascade"),
    check("build_batch_items_key_format", sql`${t.itemKey} ~ '^[a-z0-9-]{1,64}$'`),
    check("build_batch_items_status_known", sql`${t.status} in (${statusList})`),
    check("build_batch_items_position_range", sql`${t.position} between 1 and 8`),
    check("build_batch_items_attempts_nonnegative", sql`${t.attempts} >= 0`),
    ...tenantPolicies("build_batch_items", t.workspaceId, { select: readers, update: operators }),
    ...definerPolicies("build_batch_items", ["select", "insert", "update", "delete"]),
  ],
).enableRLS();

export const buildSources = pgTable(
  "build_sources",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    sourceRunId: uuid("source_run_id").notNull(),
    sourceKey: text("source_key").notNull(),
    runId: uuid("run_id").notNull(),
    projectId: uuid("project_id").notNull(),
    templateId: text("template_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "build_sources_pk",
      columns: [t.workspaceId, t.sourceRunId, t.sourceKey],
    }),
    unique("build_sources_run_unique").on(t.runId),
    foreignKey({
      name: "build_sources_source_run_fk",
      columns: [t.sourceRunId, t.workspaceId],
      foreignColumns: [runs.id, runs.workspaceId],
    }).onDelete("cascade"),
    check("build_sources_key_format", sql`${t.sourceKey} ~ '^[a-z0-9-]{1,64}$'`),
    ...tenantPolicies("build_sources", t.workspaceId, {
      select: readers,
      insert: operators,
      delete: operators,
    }),
    ...definerPolicies("build_sources", ["select", "delete"]),
  ],
).enableRLS();
