import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

import { appRole, definerPolicies } from "./rls";

export const MODEL_HEALTH_KINDS = ["text", "tool", "catalogue"] as const;
export type ModelHealthKind = (typeof MODEL_HEALTH_KINDS)[number];

export const modelHealth = pgTable(
  "model_health",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    kind: text("kind").$type<ModelHealthKind>().notNull(),
    ok: boolean("ok").notNull(),
    latencyMs: integer("latency_ms"),
    firstTokenMs: integer("first_token_ms"),
    failure: text("failure"),
    detail: text("detail"),
    probedAt: timestamp("probed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("model_health_entry_idx").on(t.provider, t.model, t.probedAt.desc()),
    index("model_health_probed_idx").on(t.probedAt),
    check("model_health_kind", sql`${t.kind} in ('text', 'tool', 'catalogue')`),
    check("model_health_detail_length", sql`char_length(${t.detail}) <= 200`),
    check("model_health_provider_length", sql`char_length(${t.provider}) between 1 and 64`),
    check("model_health_model_length", sql`char_length(${t.model}) between 1 and 200`),
    check("model_health_failure_format", sql`${t.failure} ~ '^[a-z_]{1,40}$'`),
    check(
      "model_health_timings_nonnegative",
      sql`coalesce(${t.latencyMs}, 0) >= 0 and coalesce(${t.firstTokenMs}, 0) >= 0`,
    ),
    pgPolicy("model_health_select", { for: "select", to: appRole, using: sql`true` }),
    ...definerPolicies("model_health", ["select", "insert", "delete"]),
  ],
).enableRLS();

export const modelHealthSlot = pgTable(
  "model_health_slot",
  {
    name: text("name").primaryKey(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull(),
  },
  () => [...definerPolicies("model_health_slot", ["select", "insert", "update"])],
).enableRLS();
