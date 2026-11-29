import {
  CodeFileEntrySchema,
  CodeProjectSchema,
  CodeProjectSummarySchema,
  CodeVersionSchema,
  SandboxReservationRefusalSchema,
  SandboxTierSchema,
  type BuildFile,
  type CodeFile,
  type CodeProject,
  type CodeProjectStore,
  type CodeProjectSummary,
  type CodeStoreRefusal,
  type CodeStoreResult,
  type CodeVersion,
  type SandboxMeter,
  type SandboxReservation,
  type SandboxUsage,
} from "@delegate/studio";
import { codeSourceHash } from "@delegate/studio/node";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "../client";

export function isDbCodeStoreReady(): boolean {
  return true;
}

export interface CodeTenant {
  userId: string;
  workspaceId: string;
}

type Executor = Pick<TenantTx, "execute">;

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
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

const REFUSALS: readonly [RegExp, CodeStoreRefusal][] = [
  [/code project limit reached/, "project_limit"],
  [/code version limit reached/, "version_limit"],
  [/storage is full/, "storage_full"],
  [
    /is at version|no longer the project's head|parent must be the project's latest/,
    "stale_parent",
  ],
  [/must come from a studio-code run/, "run_unknown"],
  [/has \d+ files; the limit/, "too_many_files"],
  [/source is too large/, "source_too_large"],
  [/is unchanged/, "unchanged"],
  [
    /build is too large|not a valid static build|build hash does not match|only the head version|does not belong to a version/,
    "build_too_large",
  ],
  [/not open for new versions|not found|another project/, "not_found"],
];

export function codeStoreRefusal(error: unknown): CodeStoreRefusal | null {
  const message = messageOf(error);
  return REFUSALS.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}

const iso = z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString());
const isoOrNull = z
  .union([z.date(), z.string(), z.null()])
  .transform((value) => (value === null ? null : new Date(value).toISOString()));

const ProjectRow = z.object({
  id: z.uuid(),
  workspace_id: z.uuid(),
  name: z.string(),
  template_id: z.string(),
  head_version_id: z.uuid().nullable(),
  active_run_id: z.uuid().nullable(),
  expires_at: isoOrNull,
  created_at: iso,
});

function project(row: z.infer<typeof ProjectRow>): CodeProject {
  return CodeProjectSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    templateId: row.template_id,
    headVersionId: row.head_version_id,
    activeRunId: row.active_run_id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  });
}

const SourceEntry = CodeFileEntrySchema.extend({ content: z.string() });

const VersionRow = z.object({
  id: z.uuid(),
  project_id: z.uuid(),
  number: z.number().int(),
  parent_version_id: z.uuid().nullable(),
  run_id: z.uuid(),
  template_id: z.string(),
  template_version: z.string(),
  source_hash: z.string(),
  status: z.string(),
  build_hash: z.string().nullable(),
  sources: z.array(SourceEntry),
  created_at: iso,
});

function version(row: z.infer<typeof VersionRow>): { version: CodeVersion; files: CodeFile[] } {
  return {
    version: CodeVersionSchema.parse({
      id: row.id,
      projectId: row.project_id,
      number: row.number,
      parentVersionId: row.parent_version_id,
      templateId: row.template_id,
      templateVersion: row.template_version,
      sourceHash: row.source_hash,
      files: row.sources.map(({ path, sha256, bytes, source }) => ({
        path,
        sha256,
        bytes,
        source,
      })),
      status: row.status,
      buildHash: row.build_hash,
      runId: row.run_id,
      createdAt: row.created_at,
    }),
    files: row.sources.map(({ path, content, sha256, bytes }) => ({
      path,
      content,
      sha256,
      bytes,
    })),
  };
}

const PROJECT_COLUMNS = sql`id, workspace_id, name, template_id, head_version_id, active_run_id, expires_at, created_at`;

const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));

const SummaryRow = z.object({
  id: z.uuid(),
  name: z.string(),
  template_id: z.string(),
  head_version_id: z.uuid().nullable(),
  active_run_id: z.uuid().nullable(),
  versions: count,
  head_number: z.number().int().nullable(),
  head_status: z.string().nullable(),
  head_stubs: count.nullable(),
  head_built: z.boolean().nullable(),
  created_at: iso,
  updated_at: iso,
  expires_at: isoOrNull,
});

function summary(row: z.infer<typeof SummaryRow>): CodeProjectSummary {
  return CodeProjectSummarySchema.parse({
    id: row.id,
    name: row.name,
    templateId: row.template_id,
    headVersionId: row.head_version_id,
    activeRunId: row.active_run_id,
    versions: row.versions,
    head:
      row.head_number === null || row.head_status === null
        ? null
        : {
            number: row.head_number,
            status: row.head_status,
            stubs: row.head_stubs ?? 0,
            built: row.head_built === true,
          },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  });
}

const VersionEntryRow = VersionRow.omit({ sources: true }).extend({
  entries: z.array(CodeFileEntrySchema),
});

export function createDbCodeProjectStore(db: Database, tenant: CodeTenant): CodeProjectStore {
  const as = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant.userId, fn);
  const guarded = async <T>(fn: (tx: TenantTx) => Promise<T>): Promise<CodeStoreResult<T>> => {
    try {
      return { ok: true, value: await as(fn) };
    } catch (error) {
      const refusal = codeStoreRefusal(error);
      if (refusal === null) throw error;
      return { ok: false, refusal };
    }
  };
  const one = async (tx: Executor, projectId: string) =>
    (
      await rows(
        ProjectRow,
        tx,
        sql`select ${PROJECT_COLUMNS} from studio_code_projects where id = ${projectId}`,
      )
    )[0];

  return {
    createProject(input) {
      return guarded(async (tx) => {
        const [row] = await rows(
          ProjectRow,
          tx,
          sql`insert into studio_code_projects (id, workspace_id, name, template_id)
              values (${input.id}, ${tenant.workspaceId}, ${input.name}, ${input.templateId})
              returning ${PROJECT_COLUMNS}`,
        );
        if (row === undefined) throw new Error("not found");
        return project(row);
      });
    },
    async getProject(projectId) {
      const row = await as((tx) => one(tx, projectId));
      return row === undefined ? null : project(row);
    },
    async listProjects(limit) {
      const bounded = Math.min(20, Math.max(1, Math.floor(limit)));
      const found = await as((tx) =>
        rows(
          SummaryRow,
          tx,
          sql`select p.id, p.name, p.template_id, p.head_version_id, p.active_run_id,
                     p.created_at, p.updated_at, p.expires_at,
                     (select count(*) from studio_code_versions v where v.project_id = p.id) as versions,
                     h.number as head_number, h.status as head_status,
                     (h.build_hash is not null and exists (
                       select 1 from studio_code_builds b
                        where b.project_id = p.id and b.version_id = h.id)) as head_built,
                     (select count(*) from jsonb_array_elements(h.sources) e
                       where e ->> 'source' = 'default') as head_stubs
                from studio_code_projects p
                left join studio_code_versions h on h.id = p.head_version_id and h.project_id = p.id
               where p.workspace_id = ${tenant.workspaceId} and p.status = 'active'
                 and (p.expires_at is null or p.expires_at > now())
               order by p.updated_at desc, p.id
               limit ${bounded}`,
        ),
      );
      return found.map(summary);
    },
    async listVersions(projectId) {
      if (!z.uuid().safeParse(projectId).success) return [];
      const found = await as((tx) =>
        rows(
          VersionEntryRow,
          tx,
          sql`select v.id, v.project_id, v.number, v.parent_version_id, v.run_id, v.template_id,
                     v.template_version, v.source_hash, v.status, v.build_hash, v.created_at,
                     coalesce((select jsonb_agg(jsonb_build_object(
                         'path', e ->> 'path', 'sha256', e ->> 'sha256',
                         'bytes', (e ->> 'bytes')::integer, 'source', e ->> 'source')
                       order by e ->> 'path')
                       from jsonb_array_elements(v.sources) e), '[]'::jsonb) as entries
                from studio_code_versions v
               where v.project_id = ${projectId}
               order by v.number`,
        ),
      );
      return found.map((row) =>
        CodeVersionSchema.parse({
          id: row.id,
          projectId: row.project_id,
          number: row.number,
          parentVersionId: row.parent_version_id,
          templateId: row.template_id,
          templateVersion: row.template_version,
          sourceHash: row.source_hash,
          files: row.entries,
          status: row.status,
          buildHash: row.build_hash,
          runId: row.run_id,
          createdAt: row.created_at,
        }),
      );
    },
    async claimRun(projectId, runId) {
      return as(async (tx): Promise<CodeStoreResult<CodeProject>> => {
        const [row] = await rows(
          ProjectRow,
          tx,
          sql`update studio_code_projects set active_run_id = ${runId}, updated_at = now()
              where id = ${projectId} and (active_run_id is null or active_run_id = ${runId})
              returning ${PROJECT_COLUMNS}`,
        );
        if (row !== undefined) return { ok: true, value: project(row) };
        const existing = await one(tx, projectId);
        return { ok: false, refusal: existing === undefined ? "not_found" : "run_active" };
      });
    },
    async releaseRun(projectId, runId) {
      await as((tx) =>
        tx.execute(
          sql`update studio_code_projects set active_run_id = null, updated_at = now()
              where id = ${projectId} and active_run_id = ${runId}`,
        ),
      );
    },
    commitVersion(input) {
      return guarded(async (tx) => {
        const [latest] = await rows(
          z.object({ next: z.number().int() }),
          tx,
          sql`select coalesce(max(number) + 1, 0)::integer as next from studio_code_versions where project_id = ${input.projectId}`,
        );
        const sources = input.files.map((file) => ({
          path: file.path,
          content: file.content,
          sha256: file.sha256,
          bytes: file.bytes,
          source: file.source,
        }));
        const [row] = await rows(
          VersionRow,
          tx,
          sql`insert into studio_code_versions
                (id, project_id, workspace_id, number, parent_version_id, run_id, template_id,
                 template_version, source_hash, status, build_hash, sources)
              values (${input.id}, ${input.projectId}, ${tenant.workspaceId}, ${latest?.next ?? 0},
                ${input.parentVersionId}, ${input.runId}, ${input.templateId}, ${input.templateVersion},
                ${codeSourceHash(input.files)}, ${input.status}, ${input.buildHash},
                ${JSON.stringify(sources)}::jsonb)
              returning id, project_id, number, parent_version_id, run_id, template_id, template_version,
                source_hash, status, build_hash, sources, created_at`,
        );
        if (row === undefined) throw new Error("not found");
        return version(row).version;
      });
    },
    async getVersion(projectId, versionId) {
      const [row] = await as((tx) =>
        rows(
          VersionRow,
          tx,
          sql`select id, project_id, number, parent_version_id, run_id, template_id, template_version,
                source_hash, status, build_hash, sources, created_at
              from studio_code_versions where id = ${versionId} and project_id = ${projectId}`,
        ),
      );
      return row === undefined ? null : version(row);
    },
    putBuild(input) {
      return guarded(async (tx) => {
        const files = Object.fromEntries(
          input.files.map((file) => [
            file.path,
            {
              mediaType: file.mediaType,
              sha256: file.sha256,
              base64: Buffer.from(file.bytes).toString("base64"),
            },
          ]),
        );
        const [row] = await rows(
          z.object({ hash: z.string() }),
          tx,
          sql`select put_studio_code_build(${input.projectId}, ${input.versionId}, ${input.buildHash}, ${JSON.stringify(files)}::jsonb) as hash`,
        );
        return { buildHash: row?.hash ?? input.buildHash };
      });
    },
    async readBuildFile(projectId, versionId, path) {
      const [row] = await as((tx) =>
        rows(
          z.object({
            entry: z
              .object({ mediaType: z.string(), sha256: z.string(), base64: z.string() })
              .nullable(),
          }),
          tx,
          sql`select files -> ${path} as entry from studio_code_builds
              where project_id = ${projectId} and version_id = ${versionId}`,
        ),
      );
      if (row?.entry === undefined || row.entry === null) return null;
      const file: BuildFile = {
        path,
        mediaType: row.entry.mediaType,
        sha256: row.entry.sha256,
        bytes: new Uint8Array(Buffer.from(row.entry.base64, "base64")),
      };
      return file;
    },
    async readBuild(projectId, versionId) {
      const [row] = await as((tx) =>
        rows(
          z.object({
            files: z.record(
              z.string(),
              z.object({ mediaType: z.string(), sha256: z.string(), base64: z.string() }),
            ),
          }),
          tx,
          sql`select files from studio_code_builds
              where project_id = ${projectId} and version_id = ${versionId}`,
        ),
      );
      if (row === undefined) return null;
      return Object.entries(row.files).map(([path, entry]): BuildFile => ({
        path,
        mediaType: entry.mediaType,
        sha256: entry.sha256,
        bytes: new Uint8Array(Buffer.from(entry.base64, "base64")),
      }));
    },
  };
}

const ReservationRow = z.object({
  granted: z.boolean(),
  reservation_id: z.uuid().nullable(),
  reserved_ms: z.number().int().nullable(),
  refusal: z.string().nullable(),
  resets_at: isoOrNull,
});

const UsageRow = z.object({
  tier: SandboxTierSchema,
  used_ms: z.coerce.number().int(),
  limit_ms: z.coerce.number().int(),
  studio_used_ms: z.coerce.number().int(),
  studio_limit_ms: z.coerce.number().int(),
  resets_at: iso,
});

export function createDbSandboxMeter(db: Database, tenant: CodeTenant): SandboxMeter {
  const as = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant.userId, fn);
  return {
    async reserve(input): Promise<SandboxReservation> {
      const [row] = await as((tx) =>
        rows(
          ReservationRow,
          tx,
          sql`select * from reserve_sandbox_cpu(${input.workspaceId}, ${input.subject}::uuid, ${input.tier}, ${Math.ceil(input.ms)})`,
        ),
      );
      if (row?.granted === true && row.reservation_id !== null && row.reserved_ms !== null)
        return { granted: true, reservationId: row.reservation_id, reservedMs: row.reserved_ms };
      return {
        granted: false,
        refusal: SandboxReservationRefusalSchema.catch("tier").parse(row?.refusal),
        resetsAt: row?.resets_at ?? new Date().toISOString(),
      };
    },
    async settle(reservationId, usedMs) {
      await as((tx) =>
        tx.execute(
          sql`select settle_sandbox_cpu(${reservationId}, ${Math.max(0, Math.ceil(usedMs))})`,
        ),
      );
    },
    async usage(workspaceId): Promise<SandboxUsage> {
      const [row] = await as((tx) =>
        rows(UsageRow, tx, sql`select * from sandbox_cpu_usage(${workspaceId})`),
      );
      if (row === undefined) throw new Error("sandbox usage not available");
      return {
        tier: row.tier,
        usedMs: row.used_ms,
        limitMs: row.limit_ms,
        studioUsedMs: row.studio_used_ms,
        studioLimitMs: row.studio_limit_ms,
        resetsAt: row.resets_at,
      };
    },
  };
}
