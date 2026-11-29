import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "../client";
import { WORKSPACE_SKILLS_MAX } from "../schema/studio-settings";

export interface SettingsTenant {
  userId: string;
  workspaceId: string;
}

export type ProjectTier = "kit" | "code";
export type LinkVisibility = "anyone" | "paused";

export interface ProjectSettingsRow {
  projectId: string;
  tier: ProjectTier;
  name: string;
  description: string;
  category: string;
  instructions: string;
  linkVisibility: LinkVisibility;
  analytics: boolean;
  updatedAt: Date | null;
}

export interface ProjectSettingsPatch {
  name?: string;
  description?: string;
  category?: string;
  instructions?: string;
  linkVisibility?: LinkVisibility;
  analytics?: boolean;
}

export interface BookmarkRow {
  versionId: string;
  name: string;
  createdAt: Date;
}

export interface PageViewRow {
  day: string;
  views: number;
}

export interface LinkAccess {
  visible: boolean;
  counted: boolean;
}

export interface WorkspaceProfileRow {
  workspaceId: string;
  name: string;
  instructions: string;
}

export interface SkillRow {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  body: string;
  source: "manual" | "url";
  sourceUrl: string | null;
  updatedAt: Date;
}

export interface SkillValues {
  name: string;
  description: string;
  triggers: string[];
  body: string;
  source: "manual" | "url";
  sourceUrl: string | null;
}

export interface WorkspaceStudioExport {
  projects: unknown[];
  versions: unknown[];
  codeProjects: unknown[];
  codeVersions: unknown[];
  agents: unknown[];
  skills: SkillRow[];
  projectSettings: unknown[];
  bookmarks: unknown[];
}

export class SkillConflictError extends Error {
  override readonly name = "SkillConflictError";
  constructor(readonly skill: string) {
    super(`A skill named ${skill} already exists in this workspace`);
  }
}

export class SkillLimitError extends Error {
  override readonly name = "SkillLimitError";
  constructor(readonly limit: number = WORKSPACE_SKILLS_MAX) {
    super(`A workspace holds at most ${String(limit)} skills`);
  }
}

export class SettingsForbiddenError extends Error {
  override readonly name = "SettingsForbiddenError";
  constructor(readonly needs: "operator" | "admin") {
    super(`Changing these settings needs the ${needs} role in this workspace`);
  }
}

export const LINK_ACCESS_FUNCTIONS = ["studio_link_access(text, boolean)"] as const;

export const EXPORT_ROW_LIMIT = 500;
export const PAGE_VIEW_MAX_DAYS = 365;

const OPERATOR_ROLES = new Set(["owner", "admin", "operator"]);
const ADMIN_ROLES = new Set(["owner", "admin"]);

const isUuid = (value: string) => z.uuid().safeParse(value).success;

async function rows<T extends z.ZodType>(row: T, tx: TenantTx, statement: SQL) {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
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

const RoleRowSchema = z.object({ role: z.string().nullable() });

async function roleOf(tx: TenantTx, workspaceId: string): Promise<string | null> {
  const [row] = await rows(
    RoleRowSchema,
    tx,
    sql`select app_workspace_role(${workspaceId}::uuid)::text as role`,
  );
  return row?.role ?? null;
}

const SettingsRowSchema = z.object({
  project_id: z.uuid(),
  tier: z.enum(["kit", "code"]),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  instructions: z.string().nullable(),
  link_visibility: z.enum(["anyone", "paused"]).nullable(),
  analytics_enabled: z.boolean().nullable(),
  updated_at: z.coerce.date().nullable(),
});

function settingsOf(row: z.infer<typeof SettingsRowSchema>): ProjectSettingsRow {
  return {
    projectId: row.project_id,
    tier: row.tier,
    name: row.name,
    description: row.description ?? "",
    category: row.category ?? "other",
    instructions: row.instructions ?? "",
    linkVisibility: row.link_visibility ?? "anyone",
    analytics: row.analytics_enabled ?? false,
    updatedAt: row.updated_at,
  };
}

async function readSettings(
  tx: TenantTx,
  tenant: SettingsTenant,
  projectId: string,
): Promise<ProjectSettingsRow | null> {
  const [row] = await rows(
    SettingsRowSchema,
    tx,
    sql`select p.id as project_id, 'kit' as tier, p.name, s.description, s.category, s.instructions,
               s.link_visibility, s.analytics_enabled, s.updated_at
        from studio_projects p
        left join studio_project_settings s on s.kit_project_id = p.id
        where p.id = ${projectId}::uuid and p.workspace_id = ${tenant.workspaceId}::uuid
          and p.status = 'active'
        union all
        select c.id as project_id, 'code' as tier, c.name, s.description, s.category, s.instructions,
               s.link_visibility, s.analytics_enabled, s.updated_at
        from studio_code_projects c
        left join studio_project_settings s on s.code_project_id = c.id
        where c.id = ${projectId}::uuid and c.workspace_id = ${tenant.workspaceId}::uuid
          and c.status = 'active'
        limit 1`,
  );
  return row === undefined ? null : settingsOf(row);
}

export async function getProjectSettings(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
): Promise<ProjectSettingsRow | null> {
  if (!isUuid(projectId)) return null;
  return withTenant(db, tenant.userId, (tx) => readSettings(tx, tenant, projectId));
}

const SETTINGS_COLUMNS = {
  description: "description",
  category: "category",
  instructions: "instructions",
  linkVisibility: "link_visibility",
  analytics: "analytics_enabled",
} as const satisfies Record<keyof Omit<ProjectSettingsPatch, "name">, string>;

type SettingsField = keyof typeof SETTINGS_COLUMNS;

function settingsFields(patch: ProjectSettingsPatch): SettingsField[] {
  return (Object.keys(SETTINGS_COLUMNS) as SettingsField[]).filter(
    (field) => patch[field] !== undefined,
  );
}

export async function saveProjectSettings(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
  patch: ProjectSettingsPatch,
): Promise<ProjectSettingsRow | null> {
  if (!isUuid(projectId)) return null;
  return withTenant(db, tenant.userId, async (tx) => {
    const current = await readSettings(tx, tenant, projectId);
    if (current === null) return null;
    const role = await roleOf(tx, tenant.workspaceId);
    if (role === null || !OPERATOR_ROLES.has(role)) throw new SettingsForbiddenError("operator");
    if (patch.name !== undefined) {
      const table = sql.raw(current.tier === "kit" ? "studio_projects" : "studio_code_projects");
      await tx.execute(
        sql`update ${table} set name = ${patch.name}, updated_at = now()
            where id = ${projectId}::uuid and workspace_id = ${tenant.workspaceId}::uuid`,
      );
    }
    const fields = settingsFields(patch);
    if (fields.length > 0) {
      const next = {
        description: patch.description ?? current.description,
        category: patch.category ?? current.category,
        instructions: patch.instructions ?? current.instructions,
        linkVisibility: patch.linkVisibility ?? current.linkVisibility,
        analytics: patch.analytics ?? current.analytics,
      };
      const key = sql.raw(current.tier === "kit" ? "kit_project_id" : "code_project_id");
      const updates = sql.join(
        [
          ...fields.map((field) => {
            const column = sql.raw(SETTINGS_COLUMNS[field]);
            return sql`${column} = excluded.${column}`;
          }),
          sql`updated_at = now()`,
        ],
        sql`, `,
      );
      await tx.execute(
        sql`insert into studio_project_settings
              (workspace_id, ${key}, description, category, instructions, link_visibility, analytics_enabled)
            values (${tenant.workspaceId}::uuid, ${projectId}::uuid, ${next.description}, ${next.category},
                    ${next.instructions}, ${next.linkVisibility}, ${next.analytics})
            on conflict (${key}) do update set ${updates}`,
      );
    }
    return readSettings(tx, tenant, projectId);
  });
}

const DeletedRowSchema = z.object({ deleted: z.boolean() });
const ExistsRowSchema = z.object({ id: z.uuid() });

export async function deleteStudioProject(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
): Promise<"deleted" | "not_found" | "run_active"> {
  if (!isUuid(projectId)) return "not_found";
  try {
    return await withTenant(db, tenant.userId, async (tx) => {
      const found = await rows(
        ExistsRowSchema,
        tx,
        sql`select p.id from studio_projects p
            where p.id = ${projectId}::uuid and p.workspace_id = ${tenant.workspaceId}::uuid
            union all
            select c.id from studio_code_projects c
            where c.id = ${projectId}::uuid and c.workspace_id = ${tenant.workspaceId}::uuid`,
      );
      if (found.length === 0) return "not_found";
      const [row] = await rows(
        DeletedRowSchema,
        tx,
        sql`select delete_studio_project(${projectId}::uuid) as deleted`,
      );
      return row?.deleted === true ? "deleted" : "not_found";
    });
  } catch (error) {
    if (messageOf(error).includes("a build is running")) return "run_active";
    throw error;
  }
}

const BookmarkRowSchema = z.object({
  version_id: z.uuid(),
  name: z.string(),
  created_at: z.coerce.date(),
});

function bookmarkOf(row: z.infer<typeof BookmarkRowSchema>): BookmarkRow {
  return { versionId: row.version_id, name: row.name, createdAt: row.created_at };
}

export async function listBookmarks(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
): Promise<BookmarkRow[]> {
  if (!isUuid(projectId)) return [];
  const found = await withTenant(db, tenant.userId, (tx) =>
    rows(
      BookmarkRowSchema,
      tx,
      sql`select b.version_id, b.name, b.created_at from studio_version_bookmarks b
          where b.project_id = ${projectId}::uuid and b.workspace_id = ${tenant.workspaceId}::uuid
          order by b.created_at, b.version_id
          limit 200`,
    ),
  );
  return found.map(bookmarkOf);
}

export async function setBookmark(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
  versionId: string,
  name: string,
): Promise<BookmarkRow | null> {
  if (!isUuid(projectId) || !isUuid(versionId)) return null;
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return null;
  return withTenant(db, tenant.userId, async (tx) => {
    const version = await rows(
      ExistsRowSchema,
      tx,
      sql`select v.id from studio_versions v
          join studio_projects p on p.id = v.project_id
          where v.id = ${versionId}::uuid and v.project_id = ${projectId}::uuid
            and v.workspace_id = ${tenant.workspaceId}::uuid and p.status = 'active'`,
    );
    if (version.length === 0) return null;
    const [row] = await rows(
      BookmarkRowSchema,
      tx,
      sql`insert into studio_version_bookmarks (version_id, project_id, workspace_id, name)
          values (${versionId}::uuid, ${projectId}::uuid, ${tenant.workspaceId}::uuid, ${trimmed})
          on conflict (version_id) do update set name = excluded.name
          returning version_id, name, created_at`,
    );
    return row === undefined ? null : bookmarkOf(row);
  });
}

export async function removeBookmark(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
  versionId: string,
): Promise<boolean> {
  if (!isUuid(projectId) || !isUuid(versionId)) return false;
  const removed = await withTenant(db, tenant.userId, (tx) =>
    rows(
      z.object({ version_id: z.uuid() }),
      tx,
      sql`delete from studio_version_bookmarks b
          where b.version_id = ${versionId}::uuid and b.project_id = ${projectId}::uuid
            and b.workspace_id = ${tenant.workspaceId}::uuid
          returning b.version_id`,
    ),
  );
  return removed.length > 0;
}

const PageViewRowSchema = z.object({ day: z.string(), views: z.coerce.number().int() });

export async function pageViews(
  db: Database,
  tenant: SettingsTenant,
  projectId: string,
  days: number,
): Promise<PageViewRow[]> {
  if (!isUuid(projectId)) return [];
  const span = Math.min(PAGE_VIEW_MAX_DAYS, Math.max(1, Math.floor(days)));
  const found = await withTenant(db, tenant.userId, (tx) =>
    rows(
      PageViewRowSchema,
      tx,
      sql`select v.day::text as day, v.views from studio_page_views v
          where v.project_id = ${projectId}::uuid and v.workspace_id = ${tenant.workspaceId}::uuid
            and v.day > (now() at time zone 'utc')::date - ${span}::integer
          order by v.day`,
    ),
  );
  return found.map((row) => ({ day: row.day, views: row.views }));
}

const AccessRowSchema = z.object({ visible: z.boolean(), counted: z.boolean() });

export async function recordLinkAccess(
  db: Database,
  slug: string,
  count: boolean,
): Promise<LinkAccess> {
  if (slug.length === 0 || slug.length > 64) return { visible: true, counted: false };
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    const [row] = await rows(
      AccessRowSchema,
      tx,
      sql`select * from studio_link_access(${slug}, ${count})`,
    );
    return row ?? { visible: true, counted: false };
  });
}

const ProfileRowSchema = z.object({
  workspace_id: z.uuid(),
  name: z.string(),
  instructions: z.string(),
});

async function readProfile(
  tx: TenantTx,
  tenant: SettingsTenant,
): Promise<WorkspaceProfileRow | null> {
  const [row] = await rows(
    ProfileRowSchema,
    tx,
    sql`select w.id as workspace_id, w.name, coalesce(s.instructions, '') as instructions
        from workspaces w
        left join workspace_settings s on s.workspace_id = w.id
        where w.id = ${tenant.workspaceId}::uuid`,
  );
  return row === undefined
    ? null
    : { workspaceId: row.workspace_id, name: row.name, instructions: row.instructions };
}

export async function getWorkspaceProfile(
  db: Database,
  tenant: SettingsTenant,
): Promise<WorkspaceProfileRow | null> {
  return withTenant(db, tenant.userId, (tx) => readProfile(tx, tenant));
}

async function requireAdmin(tx: TenantTx, workspaceId: string): Promise<void> {
  const role = await roleOf(tx, workspaceId);
  if (role === null || !ADMIN_ROLES.has(role)) throw new SettingsForbiddenError("admin");
}

async function ensureSettingsRow(tx: TenantTx, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`insert into workspace_settings (workspace_id) values (${workspaceId}::uuid)
        on conflict (workspace_id) do nothing`,
  );
}

export async function saveWorkspaceProfile(
  db: Database,
  tenant: SettingsTenant,
  patch: { name?: string; instructions?: string },
): Promise<WorkspaceProfileRow | null> {
  return withTenant(db, tenant.userId, async (tx) => {
    const current = await readProfile(tx, tenant);
    if (current === null) return null;
    await requireAdmin(tx, tenant.workspaceId);
    if (patch.name !== undefined)
      await tx.execute(
        sql`update workspaces set name = ${patch.name} where id = ${tenant.workspaceId}::uuid`,
      );
    if (patch.instructions !== undefined)
      await tx.execute(
        sql`insert into workspace_settings (workspace_id, instructions)
            values (${tenant.workspaceId}::uuid, ${patch.instructions})
            on conflict (workspace_id) do update
            set instructions = excluded.instructions, updated_at = now()`,
      );
    return readProfile(tx, tenant);
  });
}

const SkillRowSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  triggers: z.array(z.string()),
  body: z.string(),
  source: z.enum(["manual", "url"]),
  source_url: z.string().nullable(),
  updated_at: z.coerce.date(),
});

function skillOf(row: z.infer<typeof SkillRowSchema>): SkillRow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    triggers: row.triggers,
    body: row.body,
    source: row.source,
    sourceUrl: row.source_url,
    updatedAt: row.updated_at,
  };
}

const SKILL_COLUMNS = sql.raw(
  "s.id, s.name, s.description, s.triggers, s.body, s.source, s.source_url, s.updated_at",
);

function textArray(values: readonly string[]): SQL {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))::text[]`;
}

function skillFailure(error: unknown, name: string): never {
  const message = messageOf(error);
  if (message.includes("workspace_skills_workspace_name_unique"))
    throw new SkillConflictError(name);
  if (message.includes("workspace skill limit reached")) throw new SkillLimitError();
  throw error;
}

export async function listSkills(db: Database, tenant: SettingsTenant): Promise<SkillRow[]> {
  const found = await withTenant(db, tenant.userId, (tx) =>
    rows(
      SkillRowSchema,
      tx,
      sql`select ${SKILL_COLUMNS} from workspace_skills s
          where s.workspace_id = ${tenant.workspaceId}::uuid
          order by s.name
          limit ${WORKSPACE_SKILLS_MAX}`,
    ),
  );
  return found.map(skillOf);
}

export async function createSkill(
  db: Database,
  tenant: SettingsTenant,
  values: SkillValues,
): Promise<SkillRow> {
  try {
    return await withTenant(db, tenant.userId, async (tx) => {
      await requireAdmin(tx, tenant.workspaceId);
      await ensureSettingsRow(tx, tenant.workspaceId);
      const [row] = await rows(
        SkillRowSchema,
        tx,
        sql`insert into workspace_skills as s (workspace_id, name, description, triggers, body, source, source_url)
            values (${tenant.workspaceId}::uuid, ${values.name}, ${values.description},
                    ${textArray(values.triggers)}, ${values.body}, ${values.source}, ${values.sourceUrl})
            returning ${SKILL_COLUMNS}`,
      );
      if (row === undefined) throw new Error("workspace skill insert returned no row");
      return skillOf(row);
    });
  } catch (error) {
    return skillFailure(error, values.name);
  }
}

export async function updateSkill(
  db: Database,
  tenant: SettingsTenant,
  skillId: string,
  values: Omit<SkillValues, "source" | "sourceUrl">,
): Promise<SkillRow | null> {
  if (!isUuid(skillId)) return null;
  try {
    return await withTenant(db, tenant.userId, async (tx) => {
      await requireAdmin(tx, tenant.workspaceId);
      const [row] = await rows(
        SkillRowSchema,
        tx,
        sql`update workspace_skills as s
            set name = ${values.name}, description = ${values.description},
                triggers = ${textArray(values.triggers)}, body = ${values.body}
            where s.id = ${skillId}::uuid and s.workspace_id = ${tenant.workspaceId}::uuid
            returning ${SKILL_COLUMNS}`,
      );
      return row === undefined ? null : skillOf(row);
    });
  } catch (error) {
    return skillFailure(error, values.name);
  }
}

export async function deleteSkill(
  db: Database,
  tenant: SettingsTenant,
  skillId: string,
): Promise<boolean> {
  if (!isUuid(skillId)) return false;
  const removed = await withTenant(db, tenant.userId, async (tx) => {
    await requireAdmin(tx, tenant.workspaceId);
    return rows(
      z.object({ id: z.uuid() }),
      tx,
      sql`delete from workspace_skills s
          where s.id = ${skillId}::uuid and s.workspace_id = ${tenant.workspaceId}::uuid
          returning s.id`,
    );
  });
  return removed.length > 0;
}

const AnyRowSchema = z.record(z.string(), z.unknown());

export async function exportWorkspaceStudio(
  db: Database,
  tenant: SettingsTenant,
): Promise<WorkspaceStudioExport> {
  const workspace = tenant.workspaceId;
  return withTenant(db, tenant.userId, async (tx) => {
    const all = (statement: SQL) => rows(AnyRowSchema, tx, statement);
    const projects = await all(
      sql`select p.id, p.name, p.archetype, p.status, p.head_version_id, p.created_at, p.updated_at, p.expires_at
          from studio_projects p where p.workspace_id = ${workspace}::uuid
          order by p.created_at limit ${EXPORT_ROW_LIMIT}`,
    );
    const versions = await all(
      sql`select v.id, v.project_id, v.parent_version_id, v.number, v.label, v.status, v.mode,
                 v.kit_version, v.spec_hash, v.output_hash, v.spec, v.created_at
          from studio_versions v where v.workspace_id = ${workspace}::uuid
          order by v.project_id, v.number limit ${EXPORT_ROW_LIMIT}`,
    );
    const codeProjects = await all(
      sql`select c.id, c.name, c.template_id, c.status, c.head_version_id, c.created_at, c.updated_at, c.expires_at
          from studio_code_projects c where c.workspace_id = ${workspace}::uuid
          order by c.created_at limit ${EXPORT_ROW_LIMIT}`,
    );
    const codeVersions = await all(
      sql`select v.id, v.project_id, v.parent_version_id, v.number, v.status, v.template_id,
                 v.template_version, v.source_hash, v.build_hash, v.sources, v.created_at
          from studio_code_versions v where v.workspace_id = ${workspace}::uuid
          order by v.project_id, v.number limit ${EXPORT_ROW_LIMIT}`,
    );
    const agents = await all(
      sql`select a.id, a.slug, a.spec, a.version, a.status, a.created_at, a.updated_at
          from custom_agents a where a.workspace_id = ${workspace}::uuid
          order by a.created_at limit ${EXPORT_ROW_LIMIT}`,
    );
    const skills = await rows(
      SkillRowSchema,
      tx,
      sql`select ${SKILL_COLUMNS} from workspace_skills s
          where s.workspace_id = ${workspace}::uuid order by s.name limit ${WORKSPACE_SKILLS_MAX}`,
    );
    const projectSettings = await all(
      sql`select coalesce(s.kit_project_id, s.code_project_id) as project_id,
                 case when s.kit_project_id is null then 'code' else 'kit' end as tier,
                 s.description, s.category, s.instructions, s.link_visibility, s.analytics_enabled, s.updated_at
          from studio_project_settings s where s.workspace_id = ${workspace}::uuid
          order by s.updated_at limit ${EXPORT_ROW_LIMIT}`,
    );
    const bookmarks = await all(
      sql`select b.version_id, b.project_id, b.name, b.created_at
          from studio_version_bookmarks b where b.workspace_id = ${workspace}::uuid
          order by b.created_at limit ${EXPORT_ROW_LIMIT}`,
    );
    return {
      projects,
      versions,
      codeProjects,
      codeVersions,
      agents,
      skills: skills.map(skillOf),
      projectSettings,
      bookmarks,
    };
  });
}
