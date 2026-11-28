import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { currentUserId, definerPolicies, operators, readers, tenantPolicies } from "./rls";
import { runs } from "./runs";
import { users, workspaces } from "./tenancy";

export const STUDIO_ARCHETYPES = [
  "landing",
  "business",
  "portfolio",
  "docs",
  "dashboard",
  "tracker",
  "directory",
  "intake",
] as const;
export const STUDIO_PROJECT_STATUSES = ["active", "archived"] as const;
export const STUDIO_GENERATION_MODES = ["model", "mixed", "fallback", "user"] as const;
export const STUDIO_VERSION_STATUSES = ["scaffold", "checked", "partial"] as const;
export const STUDIO_PUBLICATION_STATUSES = ["live", "suspended", "revoked", "expired"] as const;
export const STUDIO_REPORT_REASONS = [
  "phishing",
  "scam",
  "malware",
  "impersonation",
  "illegal",
  "other",
] as const;
export const STUDIO_SPEC_MAX_TEXT_BYTES = 131_072;
export const STUDIO_BLOB_MAX_BYTES = 262_144;

const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

const SHA256 = "'^[0-9a-f]{64}$'";

export const studioProjects = pgTable(
  "studio_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    archetype: text("archetype").notNull(),
    status: text("status").notNull().default("active"),
    headVersionId: uuid("head_version_id"),
    activeRunId: uuid("active_run_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [
    unique("studio_projects_id_workspace_unique").on(t.id, t.workspaceId),
    index("studio_projects_workspace_updated_idx").on(t.workspaceId, t.updatedAt),
    index("studio_projects_expires_idx").on(t.expiresAt),
    check("studio_projects_name_length", sql`char_length(${t.name}) between 1 and 80`),
    check("studio_projects_archetype_known", sql`${t.archetype} in (${list(STUDIO_ARCHETYPES)})`),
    check("studio_projects_status_known", sql`${t.status} in (${list(STUDIO_PROJECT_STATUSES)})`),
    ...tenantPolicies(
      "studio_projects",
      t.workspaceId,
      { select: readers, insert: operators, update: operators },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("studio_projects", ["select", "update", "delete"]),
  ],
).enableRLS();

export const studioVersions = pgTable(
  "studio_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    number: integer("number").notNull(),
    parentVersionId: uuid("parent_version_id"),
    runId: uuid("run_id").notNull(),
    label: text("label").notNull(),
    spec: jsonb("spec").$type<unknown>().notNull(),
    specHash: text("spec_hash").notNull(),
    outputHash: text("output_hash").notNull(),
    kitVersion: text("kit_version").notNull(),
    mode: text("mode").notNull(),
    status: text("status").notNull(),
    blocks: jsonb("blocks").$type<unknown>().notNull(),
    checks: jsonb("checks").$type<unknown>(),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "studio_versions_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "studio_versions_run_fk",
      columns: [t.runId, t.workspaceId],
      foreignColumns: [runs.id, runs.workspaceId],
    }).onDelete("cascade"),
    unique("studio_versions_id_project_unique").on(t.id, t.projectId),
    unique("studio_versions_project_number_unique").on(t.projectId, t.number),
    index("studio_versions_run_idx").on(t.runId),
    check("studio_versions_number_nonnegative", sql`${t.number} >= 0`),
    check("studio_versions_label_length", sql`char_length(${t.label}) between 1 and 120`),
    check(
      "studio_versions_hash_format",
      sql`${t.specHash} ~ ${sql.raw(SHA256)} and ${t.outputHash} ~ ${sql.raw(SHA256)}`,
    ),
    check(
      "studio_versions_kit_version_format",
      sql`${t.kitVersion} ~ '^[0-9]{1,4}(\\.[0-9]{1,4}){2}$'`,
    ),
    check("studio_versions_mode_known", sql`${t.mode} in (${list(STUDIO_GENERATION_MODES)})`),
    check("studio_versions_status_known", sql`${t.status} in (${list(STUDIO_VERSION_STATUSES)})`),
    check(
      "studio_versions_spec_is_bounded_object",
      sql`jsonb_typeof(${t.spec}) = 'object' and octet_length(${t.spec}::text) <= ${sql.raw(String(STUDIO_SPEC_MAX_TEXT_BYTES))}`,
    ),
    check(
      "studio_versions_spec_belongs_to_project",
      sql`${t.spec}->>'projectId' = ${t.projectId}::text`,
    ),
    ...tenantPolicies(
      "studio_versions",
      t.workspaceId,
      { select: readers, insert: operators },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("studio_versions", ["select"]),
  ],
).enableRLS();

export const studioBlobs = pgTable(
  "studio_blobs",
  {
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    sha256: text("sha256").notNull(),
    mediaType: text("media_type").notNull(),
    bytes: bytea("bytes").notNull(),
    size: integer("size").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "studio_blobs_pk", columns: [t.projectId, t.sha256] }),
    foreignKey({
      name: "studio_blobs_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    check("studio_blobs_hash_format", sql`${t.sha256} ~ ${sql.raw(SHA256)}`),
    check(
      "studio_blobs_size_bounded",
      sql`${t.size} = octet_length(${t.bytes}) and ${t.size} between 1 and ${sql.raw(String(STUDIO_BLOB_MAX_BYTES))}`,
    ),
    check("studio_blobs_media_type_length", sql`char_length(${t.mediaType}) between 3 and 80`),
    ...tenantPolicies("studio_blobs", t.workspaceId, { select: readers, insert: operators }),
    ...definerPolicies("studio_blobs", ["select"]),
  ],
).enableRLS();

export const studioPublications = pgTable(
  "studio_publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    versionId: uuid("version_id").notNull(),
    slug: text("slug").notNull().unique(),
    status: text("status").notNull().default("live"),
    specHash: text("spec_hash").notNull(),
    outputHash: text("output_hash").notNull(),
    kitVersion: text("kit_version").notNull(),
    runId: uuid("run_id").notNull(),
    publishedBy: uuid("published_by").references(() => users.id, { onDelete: "set null" }),
    githubUserId: bigint("github_user_id", { mode: "number" }).notNull(),
    githubLogin: text("github_login").notNull(),
    reports: integer("reports").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    suspendedReason: text("suspended_reason"),
  },
  (t) => [
    foreignKey({
      name: "studio_publications_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "studio_publications_version_fk",
      columns: [t.versionId, t.projectId],
      foreignColumns: [studioVersions.id, studioVersions.projectId],
    }).onDelete("cascade"),
    index("studio_publications_workspace_status_idx").on(t.workspaceId, t.status),
    index("studio_publications_github_user_idx").on(t.githubUserId, t.createdAt),
    unique("studio_publications_run_unique").on(t.runId),
    check(
      "studio_publications_kit_version_format",
      sql`${t.kitVersion} ~ '^[0-9]{1,4}(\\.[0-9]{1,4}){2}$'`,
    ),
    check("studio_publications_slug_format", sql`${t.slug} ~ '^[A-Za-z0-9_-]{22}$'`),
    check(
      "studio_publications_status_known",
      sql`${t.status} in (${list(STUDIO_PUBLICATION_STATUSES)})`,
    ),
    check(
      "studio_publications_hash_format",
      sql`${t.specHash} ~ ${sql.raw(SHA256)} and ${t.outputHash} ~ ${sql.raw(SHA256)}`,
    ),
    check("studio_publications_reports_nonnegative", sql`${t.reports} >= 0`),
    check("studio_publications_expiry_after_creation", sql`${t.expiresAt} > ${t.createdAt}`),
    ...tenantPolicies("studio_publications", t.workspaceId, { select: readers }),
    ...definerPolicies("studio_publications", ["select", "insert", "update"]),
  ],
).enableRLS();

export const studioReports = pgTable(
  "studio_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    publicationId: uuid("publication_id")
      .notNull()
      .references(() => studioPublications.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
    reporterHash: text("reporter_hash").notNull(),
    reason: text("reason").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("studio_reports_publication_reporter_unique").on(t.publicationId, t.reporterHash),
    check("studio_reports_reporter_format", sql`${t.reporterHash} ~ ${sql.raw(SHA256)}`),
    check("studio_reports_reason_known", sql`${t.reason} in (${list(STUDIO_REPORT_REASONS)})`),
    check("studio_reports_note_length", sql`${t.note} is null or char_length(${t.note}) <= 500`),
    ...tenantPolicies("studio_reports", t.workspaceId, { select: readers }),
    ...definerPolicies("studio_reports", ["select", "insert", "delete"]),
  ],
).enableRLS();

export const studioAiKeys = pgTable(
  "studio_ai_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    createdBy: uuid("created_by")
      .default(currentUserId)
      .references(() => users.id, { onDelete: "set null" }),
    prefix: text("prefix").notNull().unique(),
    keyHash: text("key_hash").notNull(),
    origins: jsonb("origins").$type<string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "studio_ai_keys_project_fk",
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [studioProjects.id, studioProjects.workspaceId],
    }).onDelete("cascade"),
    index("studio_ai_keys_project_idx").on(t.projectId),
    check("studio_ai_keys_prefix_format", sql`${t.prefix} ~ '^dpk_[A-Za-z0-9_-]{8}$'`),
    check("studio_ai_keys_hash_format", sql`${t.keyHash} ~ ${sql.raw(SHA256)}`),
    check(
      "studio_ai_keys_origins_bounded",
      sql`jsonb_typeof(${t.origins}) = 'array' and jsonb_array_length(${t.origins}) between 1 and 3`,
    ),
    ...tenantPolicies(
      "studio_ai_keys",
      t.workspaceId,
      { select: readers, insert: operators, update: operators },
      sql`${t.createdBy} = ${currentUserId}`,
    ),
    ...definerPolicies("studio_ai_keys", ["select"]),
  ],
).enableRLS();

export const studioUsage = pgTable(
  "studio_usage",
  {
    scope: text("scope").notNull(),
    subject: text("subject").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    used: integer("used").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: "studio_usage_pk", columns: [t.scope, t.subject, t.windowStart] }),
    index("studio_usage_expires_idx").on(t.expiresAt),
    check("studio_usage_expiry_after_window", sql`${t.expiresAt} > ${t.windowStart}`),
    check("studio_usage_scope_format", sql`${t.scope} ~ '^[a-z][a-z0-9.-]{0,63}$'`),
    check("studio_usage_subject_length", sql`char_length(${t.subject}) between 1 and 200`),
    check("studio_usage_used_nonnegative", sql`${t.used} >= 0`),
    ...definerPolicies("studio_usage", ["select", "insert", "update", "delete"]),
  ],
).enableRLS();

export const studioDeniedIdentities = pgTable(
  "studio_denied_identities",
  {
    githubUserId: bigint("github_user_id", { mode: "number" }).primaryKey(),
    githubLogin: text("github_login").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "studio_denied_identities_reason_length",
      sql`char_length(${t.reason}) between 1 and 200`,
    ),
    ...definerPolicies("studio_denied_identities", ["select", "insert", "delete"]),
  ],
).enableRLS();

export const studioTotals = pgTable(
  "studio_totals",
  {
    id: boolean("id").primaryKey().default(true),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    check("studio_totals_single_row", sql`${t.id}`),
    check("studio_totals_bytes_nonnegative", sql`${t.bytes} >= 0`),
    ...definerPolicies("studio_totals", ["select", "insert", "update"]),
  ],
).enableRLS();
