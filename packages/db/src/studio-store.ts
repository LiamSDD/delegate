import {
  AiKeyRecordSchema,
  decodeDatasetTable,
  DesignSpecSchema,
  fillCounts,
  ProjectSchema,
  ProjectSpecSchema,
  PublicationSchema,
  QUOTA_BATCH_MAX,
  STUDIO_RETENTION,
  VersionWithSpecSchema,
  type AiKeyRecord,
  type DatasetTable,
  type Project,
  type ProjectCardSource,
  type PublicStudioReader,
  type Publication,
  type QuotaBatchDecision,
  type QuotaDecision,
  type QuotaStore,
  type QuotaTake,
  type StoreRefusal,
  type StoreResult,
  type StudioStore,
  type Version,
  type VersionWithSpec,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "./client";

export interface StudioScope {
  userId: string;
  workspaceId: string;
}

export const STUDIO_STORE_MIGRATION = "0013_studio" as const;

export const UNDISCLOSED_RUN_ID = "00000000-0000-0000-0000-000000000000";

type Executor = Pick<TenantTx, "execute">;

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

interface DatabaseFailure {
  code: string | null;
  message: string;
}

function failureOf(error: unknown): DatabaseFailure {
  const messages: string[] = [];
  let code: string | null = null;
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current instanceof Error; depth += 1) {
    messages.push(current.message);
    const candidate = (current as { code?: unknown }).code;
    if (code === null && typeof candidate === "string" && /^[0-9A-Z]{5}$/.test(candidate))
      code = candidate;
    current = current.cause;
  }
  return { code, message: messages.join(" | ") };
}

const REFUSALS: readonly (readonly [RegExp, StoreRefusal])[] = [
  [/studio storage is full/, "storage_full"],
  [/studio project limit reached/, "project_limit"],
  [/studio version limit reached/, "version_limit"],
  [/studio dataset limit reached/, "blob_limit"],
  [/is at version \S+, not/, "stale_parent"],
  [/parent version belongs to another project/, "stale_parent"],
  [/does not match the approved hashes/, "stale_parent"],
  [/studio version is unchanged/, "unchanged"],
  [/too large for a guest project/, "spec_too_large"],
  [/studio_versions_spec_is_bounded_object|studio_blobs_size_bounded/, "spec_too_large"],
  [/must come from a studio run in the same workspace|studio_versions_run_fk/, "run_unknown"],
  [/this GitHub account may not publish/, "identity_denied"],
  [/studio publication limit reached/, "publication_limit"],
  [
    /was taken down, so it cannot be published again|publishing needs|this approval was already used|the expiry must be in the future/,
    "not_authorised",
  ],
  [
    /not open for new (?:versions|data)|studio project not found|archived or expired|studio_(?:versions|blobs|ai_keys)_project_fk/,
    "not_found",
  ],
];

export function studioStoreRefusal(error: unknown): StoreRefusal | null {
  const failure = failureOf(error);
  if (failure.code === "53100") return "storage_full";
  return REFUSALS.find(([pattern]) => pattern.test(failure.message))?.[1] ?? null;
}

const iso = z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString());
const isoOrNull = z
  .union([z.date(), z.string(), z.null()])
  .transform((value) => (value === null ? null : new Date(value).toISOString()));
const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));
const bytes = z
  .custom<Uint8Array>((value) => value instanceof Uint8Array)
  .transform((value) => new Uint8Array(value));

const ProjectRow = z.object({
  id: z.uuid(),
  workspace_id: z.uuid(),
  name: z.string(),
  archetype: z.string(),
  status: z.string(),
  head_version_id: z.uuid().nullable(),
  active_run_id: z.uuid().nullable(),
  versions: count,
  created_at: iso,
  updated_at: iso,
  expires_at: isoOrNull,
});

function toProject(row: z.infer<typeof ProjectRow>): Project {
  return ProjectSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    archetype: row.archetype,
    status: row.status,
    headVersionId: row.head_version_id,
    activeRunId: row.active_run_id,
    versions: row.versions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  });
}

const ProjectCardRow = ProjectRow.extend({
  head_name: z.string().nullable(),
  head_theme: z.unknown(),
});

function toProjectCard(row: z.infer<typeof ProjectCardRow>): ProjectCardSource {
  const theme = DesignSpecSchema.safeParse(row.head_theme);
  return {
    project: toProject(row),
    head:
      row.head_version_id === null || row.head_name === null || !theme.success
        ? null
        : { versionId: row.head_version_id, name: row.head_name, theme: theme.data },
  };
}

const VersionRow = z.object({
  id: z.uuid(),
  project_id: z.uuid(),
  number: z.number().int(),
  parent_version_id: z.uuid().nullable(),
  run_id: z.uuid(),
  label: z.string(),
  spec: z.unknown(),
  spec_hash: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  mode: z.string(),
  status: z.string(),
  blocks: z.unknown(),
  checks: z.unknown(),
  created_at: iso,
});

function toVersionWithSpec(row: z.infer<typeof VersionRow>): VersionWithSpec {
  return VersionWithSpecSchema.parse({
    id: row.id,
    projectId: row.project_id,
    number: row.number,
    parentVersionId: row.parent_version_id,
    runId: row.run_id,
    label: row.label,
    specHash: row.spec_hash,
    outputHash: row.output_hash,
    kitVersion: row.kit_version,
    mode: row.mode,
    status: row.status,
    blocks: row.blocks,
    checks: row.checks ?? null,
    createdAt: row.created_at,
    spec: row.spec,
  });
}

function withoutSpec({ spec: _spec, ...version }: VersionWithSpec): Version {
  return version;
}

const PublicationRow = z.object({
  id: z.uuid(),
  project_id: z.uuid(),
  version_id: z.uuid(),
  slug: z.string(),
  status: z.string(),
  spec_hash: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  run_id: z.uuid(),
  github_login: z.string(),
  reports: count,
  created_at: iso,
  expires_at: iso,
  suspended_reason: z.string().nullable(),
});

function toPublication(row: z.infer<typeof PublicationRow>): Publication {
  return PublicationSchema.parse({
    id: row.id,
    projectId: row.project_id,
    versionId: row.version_id,
    slug: row.slug,
    status: row.status,
    specHash: row.spec_hash,
    outputHash: row.output_hash,
    kitVersion: row.kit_version,
    runId: row.run_id,
    publishedByGithubLogin: row.github_login,
    reports: row.reports,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    suspendedReason: row.suspended_reason,
  });
}

const AiKeyRow = z.object({
  id: z.uuid(),
  project_id: z.uuid(),
  prefix: z.string(),
  origins: z.array(z.string()),
  created_at: iso,
  expires_at: isoOrNull,
  revoked_at: isoOrNull,
});

function toAiKey(row: z.infer<typeof AiKeyRow>): AiKeyRecord {
  return AiKeyRecordSchema.parse({
    id: row.id,
    projectId: row.project_id,
    prefix: row.prefix,
    origins: row.origins,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  });
}

const PROJECT_SELECT = sql`select p.id, p.workspace_id, p.name, p.archetype, p.status, p.head_version_id,
       p.active_run_id, p.created_at, p.updated_at, p.expires_at,
       (select count(*) from studio_versions v where v.project_id = p.id) as versions
  from studio_projects p`;

const LIVE = sql`(p.expires_at is null or p.expires_at > now())`;

const VERSION_COLUMNS = sql`v.id, v.project_id, v.number, v.parent_version_id, v.run_id, v.label, v.spec,
       v.spec_hash, v.output_hash, v.kit_version, v.mode, v.status, v.blocks, v.checks, v.created_at`;

const PUBLICATION_COLUMNS = sql`id, project_id, version_id, slug,
       case when status = 'live' and expires_at <= now() then 'expired' else status end as status,
       spec_hash, output_hash, kit_version, run_id, github_login, reports, created_at, expires_at,
       suspended_reason`;

const uuid = z.uuid();
const isUuid = (value: string) => uuid.safeParse(value).success;

const TierRow = z.object({ anonymous: z.boolean(), stored: count });

export function createDbStudioStore(db: Database, scope: StudioScope): StudioStore {
  const tenant = { userId: uuid.parse(scope.userId), workspaceId: uuid.parse(scope.workspaceId) };
  const as = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant.userId, fn);
  const guarded = async <T>(fn: (tx: TenantTx) => Promise<StoreResult<T>>) => {
    try {
      return await as(fn);
    } catch (error: unknown) {
      const refusal = studioStoreRefusal(error);
      if (refusal === null) throw error;
      const refused: StoreResult<T> = { ok: false, refusal };
      return refused;
    }
  };
  const refuse = <T>(refusal: StoreRefusal): StoreResult<T> => ({ ok: false, refusal });
  const liveProject = async (tx: Executor, projectId: string) => {
    if (!isUuid(projectId)) return null;
    const [row] = await rows(
      ProjectRow,
      tx,
      sql`${PROJECT_SELECT} where p.id = ${projectId}::uuid and ${LIVE}`,
    );
    return row === undefined ? null : toProject(row);
  };
  const versionById = async (tx: Executor, projectId: string, versionId: string) => {
    if (!isUuid(projectId) || !isUuid(versionId)) return null;
    const [row] = await rows(
      VersionRow,
      tx,
      sql`select ${VERSION_COLUMNS} from studio_versions v
          join studio_projects p on p.id = v.project_id
          where v.id = ${versionId}::uuid and v.project_id = ${projectId}::uuid and ${LIVE}`,
    );
    return row === undefined ? null : toVersionWithSpec(row);
  };

  return {
    createProject(project) {
      return guarded(async (tx) => {
        const [tier] = await rows(
          TierRow,
          tx,
          sql`select (w.is_demo and not exists (
                       select 1 from github_installations i
                       where i.workspace_id = w.id and i.github_user_id is not null
                     )) as anonymous,
                     studio_storage_bytes() as stored
              from workspaces w where w.id = ${tenant.workspaceId}::uuid`,
        );
        if (tier === undefined) return refuse("not_found");
        const guestCeiling =
          STUDIO_RETENTION.storageBudgetBytes * STUDIO_RETENTION.storageRefuseGuestsAt;
        if (tier.anonymous && tier.stored >= guestCeiling) return refuse("storage_full");
        await tx.execute(
          sql`insert into studio_projects (id, workspace_id, name, archetype)
              values (${uuid.parse(project.id)}::uuid, ${tenant.workspaceId}::uuid,
                      ${project.name}, ${project.archetype})`,
        );
        const created = await liveProject(tx, project.id);
        return created === null ? refuse("not_found") : { ok: true, value: created };
      });
    },
    getProject: (projectId) => as((tx) => liveProject(tx, projectId)),
    async listProjects(limit) {
      const bounded = Math.min(50, Math.max(1, Math.floor(limit)));
      const found = await as((tx) =>
        rows(
          ProjectRow,
          tx,
          sql`${PROJECT_SELECT}
              where p.workspace_id = ${tenant.workspaceId}::uuid and ${LIVE}
              order by p.updated_at desc, p.id
              limit ${bounded}`,
        ),
      );
      return found.map(toProject);
    },
    async listProjectCards(limit) {
      const bounded = Math.min(50, Math.max(1, Math.floor(limit)));
      const found = await as((tx) =>
        rows(
          ProjectCardRow,
          tx,
          sql`select p.id, p.workspace_id, p.name, p.archetype, p.status, p.head_version_id,
                     p.active_run_id, p.created_at, p.updated_at, p.expires_at,
                     (select count(*) from studio_versions v where v.project_id = p.id) as versions,
                     h.spec ->> 'name' as head_name, h.spec -> 'theme' as head_theme
                from studio_projects p
                left join studio_versions h on h.id = p.head_version_id and h.project_id = p.id
               where p.workspace_id = ${tenant.workspaceId}::uuid and ${LIVE}
               order by p.updated_at desc, p.id
               limit ${bounded}`,
        ),
      );
      return found.map(toProjectCard);
    },
    async archiveProject(projectId) {
      if (!isUuid(projectId)) return false;
      const updated = await as((tx) =>
        rows(
          z.object({ id: z.uuid() }),
          tx,
          sql`update studio_projects p set status = 'archived', updated_at = now()
              where p.id = ${projectId}::uuid and ${LIVE}
              returning p.id`,
        ),
      );
      return updated.length > 0;
    },
    claimRun(projectId, runId) {
      return guarded(async (tx) => {
        if (!isUuid(projectId) || !isUuid(runId)) return refuse("not_found");
        const claimed = await rows(
          z.object({ id: z.uuid() }),
          tx,
          sql`update studio_projects p
              set active_run_id = ${runId}::uuid, updated_at = now()
              where p.id = ${projectId}::uuid and p.status = 'active' and ${LIVE}
                and (
                  p.active_run_id is null
                  or p.active_run_id = ${runId}::uuid
                  or exists (
                    select 1 from runs r
                    where r.id = p.active_run_id and r.status in ('completed', 'failed')
                  )
                  or not exists (select 1 from runs r where r.id = p.active_run_id)
                )
              returning p.id`,
        );
        const project = await liveProject(tx, projectId);
        if (project?.status !== "active") return refuse("not_found");
        return claimed.length > 0 ? { ok: true, value: project } : refuse("run_active");
      });
    },
    async releaseRun(projectId, runId) {
      if (!isUuid(projectId) || !isUuid(runId)) return;
      await as((tx) =>
        tx.execute(
          sql`update studio_projects set active_run_id = null, updated_at = now()
              where id = ${projectId}::uuid and active_run_id = ${runId}::uuid`,
        ),
      );
    },
    commitVersion(version) {
      return guarded(async (tx) => {
        const existing = await versionById(tx, version.projectId, version.id);
        if (existing !== null) return { ok: true, value: withoutSpec(existing) };
        if (!isUuid(version.projectId) || !isUuid(version.runId)) return refuse("not_found");
        if (version.parentVersionId !== null && !isUuid(version.parentVersionId))
          return refuse("stale_parent");
        const [next] = await rows(
          z.object({ number: z.number().int() }),
          tx,
          sql`select coalesce(max(number) + 1, 0)::integer as number
              from studio_versions where project_id = ${version.projectId}::uuid`,
        );
        await tx.execute(
          sql`insert into studio_versions
                (id, project_id, workspace_id, number, parent_version_id, run_id, label, spec,
                 spec_hash, output_hash, kit_version, mode, status, blocks, checks)
              values (${uuid.parse(version.id)}::uuid, ${version.projectId}::uuid,
                ${tenant.workspaceId}::uuid, ${next?.number ?? 0}, ${version.parentVersionId}::uuid,
                ${version.runId}::uuid, ${version.label}, ${JSON.stringify(version.spec)}::jsonb,
                ${version.specHash}, ${version.outputHash}, ${version.kitVersion}, ${version.mode},
                ${version.status}, ${JSON.stringify(fillCounts(version.spec))}::jsonb,
                ${version.checks === null ? null : JSON.stringify(version.checks)}::jsonb)`,
        );
        const committed = await versionById(tx, version.projectId, version.id);
        return committed === null
          ? refuse("not_found")
          : { ok: true, value: withoutSpec(committed) };
      });
    },
    getVersion: (projectId, versionId) => as((tx) => versionById(tx, projectId, versionId)),
    async headVersion(projectId) {
      if (!isUuid(projectId)) return null;
      const [row] = await as((tx) =>
        rows(
          VersionRow,
          tx,
          sql`select ${VERSION_COLUMNS} from studio_projects p
              join studio_versions v on v.id = p.head_version_id and v.project_id = p.id
              where p.id = ${projectId}::uuid and ${LIVE}`,
        ),
      );
      return row === undefined ? null : toVersionWithSpec(row);
    },
    async listVersions(projectId) {
      if (!isUuid(projectId)) return [];
      const found = await as((tx) =>
        rows(
          VersionRow,
          tx,
          sql`select ${VERSION_COLUMNS} from studio_versions v
              join studio_projects p on p.id = v.project_id
              where v.project_id = ${projectId}::uuid and ${LIVE}
              order by v.number`,
        ),
      );
      return found.map((row) => withoutSpec(toVersionWithSpec(row)));
    },
    moveHead(projectId, move) {
      return guarded(async (tx) => {
        if (!isUuid(projectId) || !isUuid(move.versionId) || !isUuid(move.expectedHeadId))
          return refuse("not_found");
        const [row] = await rows(
          z.object({ outcome: z.enum(["moved", "stale", "run_active", "not_found"]) }),
          tx,
          sql`select studio_move_head(${projectId}::uuid, ${move.versionId}::uuid,
                                      ${move.expectedHeadId}::uuid) as outcome`,
        );
        if (row?.outcome === "stale") return refuse("stale_parent");
        if (row?.outcome === "run_active") return refuse("run_active");
        if (row?.outcome !== "moved") return refuse("not_found");
        const project = await liveProject(tx, projectId);
        return project === null ? refuse("not_found") : { ok: true, value: project };
      });
    },
    putBlob(projectId, blob) {
      if (sha256Hex(blob.bytes) !== blob.sha256)
        return Promise.reject(new Error("A studio blob must be named by the SHA-256 of its bytes"));
      return guarded(async (tx) => {
        if (!isUuid(projectId)) return refuse("not_found");
        if ((await liveProject(tx, projectId)) === null) return refuse("not_found");
        const [held] = await rows(
          z.object({ sha256: z.string() }),
          tx,
          sql`select sha256 from studio_blobs
              where project_id = ${projectId}::uuid and sha256 = ${blob.sha256}`,
        );
        if (held !== undefined) return { ok: true, value: { sha256: held.sha256 } };
        await tx.execute(
          sql`insert into studio_blobs (project_id, workspace_id, sha256, media_type, bytes, size)
              values (${projectId}::uuid, ${tenant.workspaceId}::uuid, ${blob.sha256},
                      ${blob.mediaType}, ${Buffer.from(blob.bytes)}, ${blob.bytes.byteLength})`,
        );
        return { ok: true, value: { sha256: blob.sha256 } };
      });
    },
    async getBlob(projectId, sha256) {
      if (!isUuid(projectId) || !/^[0-9a-f]{64}$/.test(sha256)) return null;
      const [row] = await as((tx) =>
        rows(
          z.object({ bytes }),
          tx,
          sql`select b.bytes from studio_blobs b
              join studio_projects p on p.id = b.project_id
              where b.project_id = ${projectId}::uuid and b.sha256 = ${sha256} and ${LIVE}`,
        ),
      );
      return row?.bytes ?? null;
    },
    publish(input) {
      return guarded(async (tx) => {
        const [row] = await rows(
          PublicationRow,
          tx,
          sql`select ${PUBLICATION_COLUMNS} from publish_studio_version(
                ${uuid.parse(input.projectId)}::uuid, ${uuid.parse(input.versionId)}::uuid,
                ${uuid.parse(input.runId)}::uuid, ${input.specHash}, ${input.outputHash},
                ${input.kitVersion}, ${input.slug}, ${input.expiresAt.toISOString()}::timestamptz)`,
        );
        return row === undefined ? refuse("not_found") : { ok: true, value: toPublication(row) };
      });
    },
    async listPublications(projectId) {
      if (!isUuid(projectId)) return [];
      const found = await as((tx) =>
        rows(
          PublicationRow,
          tx,
          sql`select ${PUBLICATION_COLUMNS} from studio_publications
              where project_id = ${projectId}::uuid
              order by created_at desc
              limit 20`,
        ),
      );
      return found.map(toPublication);
    },
    async revokePublication(publicationId) {
      if (!isUuid(publicationId)) return false;
      const [row] = await as((tx) =>
        rows(
          z.object({ revoked: z.boolean() }),
          tx,
          sql`select revoke_studio_publication(${publicationId}::uuid) as revoked`,
        ),
      );
      return row?.revoked ?? false;
    },
    createAiKey(input) {
      return guarded(async (tx) => {
        if (!isUuid(input.projectId)) return refuse("not_found");
        if ((await liveProject(tx, input.projectId)) === null) return refuse("not_found");
        const [row] = await rows(
          AiKeyRow,
          tx,
          sql`insert into studio_ai_keys (project_id, workspace_id, prefix, key_hash, origins, expires_at)
              values (${input.projectId}::uuid, ${tenant.workspaceId}::uuid, ${input.prefix},
                      ${input.keyHash}, ${JSON.stringify([...input.origins])}::jsonb,
                      ${input.expiresAt === null ? null : input.expiresAt.toISOString()}::timestamptz)
              returning id, project_id, prefix, origins, created_at, expires_at, revoked_at`,
        );
        return row === undefined ? refuse("not_found") : { ok: true, value: toAiKey(row) };
      });
    },
    async listAiKeys(projectId) {
      if (!isUuid(projectId)) return [];
      const found = await as((tx) =>
        rows(
          AiKeyRow,
          tx,
          sql`select id, project_id, prefix, origins, created_at, expires_at, revoked_at
              from studio_ai_keys where project_id = ${projectId}::uuid
              order by created_at`,
        ),
      );
      return found.map(toAiKey);
    },
    async revokeAiKey(keyId) {
      if (!isUuid(keyId)) return false;
      const revoked = await as((tx) =>
        rows(
          z.object({ id: z.uuid() }),
          tx,
          sql`update studio_ai_keys set revoked_at = now()
              where id = ${keyId}::uuid and revoked_at is null
              returning id`,
        ),
      );
      return revoked.length > 0;
    },
  };
}

function anonymous<T>(db: Database, fn: (tx: Executor) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return fn(tx);
  });
}

const ResolvedRow = z.object({
  publication_id: z.uuid(),
  project_id: z.uuid(),
  version_id: z.uuid(),
  workspace_id: z.uuid(),
  spec_hash: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  github_login: z.string(),
  reports: count,
  created_at: iso,
  expires_at: iso,
  is_demo: z.boolean(),
  spec: z.unknown(),
});

const BlobRow = z.object({ sha256: z.string(), media_type: z.string(), bytes });

const ResolvedKeyRow = z.object({
  key_id: z.uuid(),
  project_id: z.uuid(),
  workspace_id: z.uuid(),
  origins: z.array(z.string()),
  is_demo: z.boolean(),
  version_id: z.uuid(),
  spec: z.unknown(),
});

const SLUG = /^[A-Za-z0-9_-]{22}$/;

export function createDbStudioReader(db: Database): PublicStudioReader {
  return {
    async resolvePublication(slug) {
      if (!SLUG.test(slug)) return null;
      return anonymous(db, async (tx) => {
        const [row] = await rows(
          ResolvedRow,
          tx,
          sql`select * from resolve_studio_publication(${slug})`,
        );
        if (row === undefined) return null;
        const spec = ProjectSpecSchema.parse(row.spec);
        const blobs = await rows(
          BlobRow,
          tx,
          sql`select sha256, media_type, bytes from resolve_studio_publication_blobs(${slug})`,
        );
        const datasets = new Map<string, DatasetTable>();
        for (const blob of blobs) {
          const table = decodeDatasetTable(blob.bytes);
          if (table !== null) datasets.set(blob.sha256, table);
        }
        const publication = PublicationSchema.parse({
          id: row.publication_id,
          projectId: row.project_id,
          versionId: row.version_id,
          slug,
          status: "live",
          specHash: row.spec_hash,
          outputHash: row.output_hash,
          kitVersion: row.kit_version,
          runId: UNDISCLOSED_RUN_ID,
          publishedByGithubLogin: row.github_login,
          reports: row.reports,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          suspendedReason: null,
        });
        return { publication, spec, datasets, workspaceId: row.workspace_id, guest: row.is_demo };
      });
    },
    async reportPublication(input) {
      if (!SLUG.test(input.slug)) return { recorded: false, suspended: false };
      const [row] = await anonymous(db, (tx) =>
        rows(
          z.object({ recorded: z.boolean(), suspended: z.boolean() }),
          tx,
          sql`select * from report_studio_publication(${input.slug}, ${input.reporterHash},
                ${input.reason}, ${input.note ?? null})`,
        ),
      );
      return row ?? { recorded: false, suspended: false };
    },
    async resolveAiKey(prefix, keyHash) {
      const [row] = await anonymous(db, (tx) =>
        rows(ResolvedKeyRow, tx, sql`select * from resolve_studio_ai_key(${prefix}, ${keyHash})`),
      );
      if (row === undefined) return null;
      return {
        keyId: row.key_id,
        projectId: row.project_id,
        workspaceId: row.workspace_id,
        origins: row.origins,
        guest: row.is_demo,
        spec: ProjectSpecSchema.parse(row.spec),
      };
    },
  };
}

const TakeRow = z.object({ allowed: z.boolean(), used: count, resets_at: iso });

const BatchRow = z.object({
  ordinal: z.number().int(),
  scope: z.string(),
  allowed: z.boolean(),
  refused: z.boolean(),
  used: count,
  resets_at: iso,
});

export function createDbQuotaStore(db: Database): QuotaStore {
  return {
    async take(input: QuotaTake): Promise<QuotaDecision> {
      const cost = input.cost ?? 1;
      const [row] = await anonymous(db, (tx) =>
        rows(
          TakeRow,
          tx,
          sql`select * from take_studio_quota(${input.scope}, ${input.subject},
                ${input.windowSeconds}, ${input.limit}, ${cost})`,
        ),
      );
      if (row === undefined) throw new Error("take_studio_quota returned no row");
      return {
        allowed: row.allowed,
        scope: input.scope,
        used: row.used,
        limit: input.limit,
        resetsAt: row.resets_at,
      };
    },
    async takeAll(takes): Promise<QuotaBatchDecision> {
      if (takes.length === 0 || takes.length > QUOTA_BATCH_MAX)
        throw new Error(`A quota batch takes between 1 and ${String(QUOTA_BATCH_MAX)} scopes`);
      const batch = takes.map((take) => ({
        scope: take.scope,
        subject: take.subject,
        windowSeconds: take.windowSeconds,
        limit: take.limit,
        cost: take.cost ?? 1,
      }));
      const found = await anonymous(db, (tx) =>
        rows(BatchRow, tx, sql`select * from take_studio_quotas(${JSON.stringify(batch)}::jsonb)`),
      );
      const byOrdinal = new Map(found.map((row) => [row.ordinal, row]));
      const granted = found.every((row) => row.allowed);
      let refused: QuotaDecision | null = null;
      const decisions = takes.map((take, index): QuotaDecision => {
        const row = byOrdinal.get(index + 1);
        if (row === undefined) throw new Error("take_studio_quotas skipped a scope");
        const cost = take.cost ?? 1;
        const decision: QuotaDecision = {
          allowed: granted || row.used + cost <= take.limit,
          scope: take.scope,
          used: row.used,
          limit: take.limit,
          resetsAt: row.resets_at,
        };
        if (row.refused) refused = { ...decision, allowed: false };
        return decision;
      });
      return { allowed: granted, refused, decisions };
    },
    async storageBytes() {
      const [row] = await anonymous(db, (tx) =>
        rows(z.object({ bytes: count }), tx, sql`select studio_storage_bytes() as bytes`),
      );
      return row?.bytes ?? 0;
    },
  };
}
