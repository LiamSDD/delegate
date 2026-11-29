import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { workspaceSettings } from "./connections";
import { admins, currentUserId, definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { studioProjects, studioVersions } from "./studio";
import { users, workspaces } from "./tenancy";

export const STUDIO_PROJECT_CATEGORIES = [
  "business",
  "personal",
  "portfolio",
  "internal-tool",
  "community",
  "education",
  "events",
  "other",
] as const;
export const STUDIO_LINK_VISIBILITIES = ["anyone", "paused"] as const;
export const WORKSPACE_SKILL_SOURCES = ["manual", "url"] as const;
export const WORKSPACE_SKILLS_MAX = 50;

const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const workspaceSkills = pgTable(
  "workspace_skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    triggers: text("triggers")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    body: text("body").notNull(),
    source: text("source")
      .$type<(typeof WORKSPACE_SKILL_SOURCES)[number]>()
      .notNull()
      .default("manual"),
    sourceUrl: text("source_url"),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_skills_workspace_name_unique").on(t.workspaceId, t.name),
    foreignKey({
      name: "workspace_skills_settings_fk",
      columns: [t.workspaceId],
      foreignColumns: [workspaceSettings.workspaceId],
    }).onDelete("cascade"),
    index("workspace_skills_workspace_idx").on(t.workspaceId, t.updatedAt),
    check("workspace_skills_name_format", sql`${t.name} ~ '^[a-z0-9][a-z0-9-]{0,39}$'`),
    check("workspace_skills_description_length", sql`char_length(${t.description}) <= 200`),
    check("workspace_skills_body_length", sql`char_length(${t.body}) between 1 and 4000`),
    check("workspace_skills_source_known", sql`${t.source} in (${list(WORKSPACE_SKILL_SOURCES)})`),
    ...tenantPolicies("workspace_skills", t.workspaceId, {
      select: readers,
      insert: admins,
      update: admins,
      delete: admins,
    }),
    ...definerPolicies("workspace_skills", ["select"]),
  ],
).enableRLS();

export const studioProjectSettings = pgTable(
  "studio_project_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kitProjectId: uuid("kit_project_id"),
    codeProjectId: uuid("code_project_id"),
    description: text("description").notNull().default(""),
    category: text("category")
      .$type<(typeof STUDIO_PROJECT_CATEGORIES)[number]>()
      .notNull()
      .default("other"),
    instructions: text("instructions").notNull().default(""),
    linkVisibility: text("link_visibility")
      .$type<(typeof STUDIO_LINK_VISIBILITIES)[number]>()
      .notNull()
      .default("anyone"),
    analyticsEnabled: boolean("analytics_enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("studio_project_settings_kit_unique").on(t.kitProjectId),
    unique("studio_project_settings_code_unique").on(t.codeProjectId),
    foreignKey({
      name: "studio_project_settings_kit_fk",
      columns: [t.kitProjectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    index("studio_project_settings_workspace_idx").on(t.workspaceId),
    check(
      "studio_project_settings_one_project",
      sql`(${t.kitProjectId} is null) <> (${t.codeProjectId} is null)`,
    ),
    check(
      "studio_project_settings_category_known",
      sql`${t.category} in (${list(STUDIO_PROJECT_CATEGORIES)})`,
    ),
    check(
      "studio_project_settings_visibility_known",
      sql`${t.linkVisibility} in (${list(STUDIO_LINK_VISIBILITIES)})`,
    ),
    ...tenantPolicies("studio_project_settings", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
    }),
    ...definerPolicies("studio_project_settings", ["select"]),
  ],
).enableRLS();

export const studioVersionBookmarks = pgTable(
  "studio_version_bookmarks",
  {
    versionId: uuid("version_id").primaryKey(),
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    name: text("name").notNull(),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "studio_version_bookmarks_version_fk",
      columns: [t.versionId, t.projectId],
      foreignColumns: [studioVersions.id, studioVersions.projectId],
    }).onDelete("cascade"),
    foreignKey({
      name: "studio_version_bookmarks_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    index("studio_version_bookmarks_project_idx").on(t.projectId, t.createdAt),
    check(
      "studio_version_bookmarks_name_length",
      sql`char_length(btrim(${t.name})) between 1 and 60`,
    ),
    ...tenantPolicies("studio_version_bookmarks", t.workspaceId, {
      select: readers,
      insert: operators,
      update: operators,
      delete: operators,
    }),
  ],
).enableRLS();

export const studioPageViews = pgTable(
  "studio_page_views",
  {
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    views: integer("views").notNull().default(0),
  },
  (t) => [
    primaryKey({ name: "studio_page_views_pk", columns: [t.projectId, t.day] }),
    foreignKey({
      name: "studio_page_views_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    check("studio_page_views_views_nonnegative", sql`${t.views} >= 0`),
    ...tenantPolicies("studio_page_views", t.workspaceId, { select: readers }),
    ...definerPolicies("studio_page_views", ["select", "insert", "update"]),
  ],
).enableRLS();
