import { integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { workspaces } from "./tenancy";

export const STUDIO_EMBED_KINDS = ["static", "deployment"] as const;
export const STUDIO_EMBED_STATUSES = ["pending", "active", "revoked", "blocked"] as const;
export const STUDIO_EMBED_TIERS = ["kit", "code"] as const;

export const studioEmbeds = pgTable(
  "studio_embeds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    tier: text("tier").$type<(typeof STUDIO_EMBED_TIERS)[number]>().notNull().default("kit"),
    kind: text("kind").$type<(typeof STUDIO_EMBED_KINDS)[number]>().notNull(),
    versionId: uuid("version_id"),
    deploymentUrl: text("deployment_url"),
    origins: text("origins").array().notNull(),
    status: text("status")
      .$type<(typeof STUDIO_EMBED_STATUSES)[number]>()
      .notNull()
      .default("pending"),
    outputHash: text("output_hash"),
    files: jsonb("files"),
    bytes: integer("bytes").notNull().default(0),
    activatedRunId: uuid("activated_run_id"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    ...tenantPolicies("studio_embeds", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
    }),
    ...definerPolicies("studio_embeds", ["select", "update", "delete"]),
  ],
).enableRLS();
