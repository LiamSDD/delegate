import {
  EmbedSchema,
  ResolvedEmbedSchema,
  type BuildFile,
  type Embed,
  type EmbedStore,
  type EmbedStoreRefusal,
  type EmbedStoreResult,
  type ResolvedEmbed,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "../client";

export const EMBED_READER_FUNCTIONS = [
  "resolve_studio_embed(uuid)",
  "read_studio_embed_file(uuid, text)",
] as const;

export interface EmbedTenant {
  userId: string;
  workspaceId: string;
}

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

async function rows<T extends z.ZodType>(
  row: T,
  query: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await query.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

function messageOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

const REFUSALS: readonly (readonly [RegExp, EmbedStoreRefusal])[] = [
  [/embed limit reached: 5 per project/, "project_limit"],
  [/embed limit reached: 25 per workspace/, "workspace_limit"],
  [/was revoked|revoked embed cannot change/, "revoked"],
  [/only static builds|deployment embed is active or revoked/, "kind_mismatch"],
  [/build is too large/, "too_large"],
  [/output hash does not match|not a static build/, "hash_mismatch"],
  [/passing safety scan/, "not_scanned"],
  [/storage is full/, "storage_full"],
  [/studio embed: not found|studio project not found|not a built version/, "not_found"],
];

export function embedStoreRefusal(error: unknown): EmbedStoreRefusal | null {
  const message = messageOf(error);
  return REFUSALS.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}

const EmbedRowSchema = z.object({
  id: z.uuid(),
  workspace_id: z.uuid(),
  project_id: z.uuid(),
  kind: z.string(),
  version_id: z.uuid().nullable(),
  deployment_url: z.string().nullable(),
  origins: z.array(z.string()),
  status: z.string(),
  output_hash: z.string().nullable(),
  created_by: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

const COLUMNS = sql.raw(
  "id, workspace_id, project_id, kind, version_id, deployment_url, origins, status, output_hash, created_by, created_at, updated_at",
);

function toEmbed(row: z.infer<typeof EmbedRowSchema>): Embed {
  return EmbedSchema.parse({
    id: row.id,
    projectId: row.project_id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    versionId: row.version_id,
    deploymentUrl: row.deployment_url,
    origins: row.origins,
    status: row.status,
    outputHash: row.output_hash,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
}

function textArray(values: readonly string[]): SQL {
  return sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

const ResolvedRowSchema = z.object({
  embed_id: z.uuid(),
  project_id: z.uuid(),
  kind: z.string(),
  version_id: z.uuid().nullable(),
  deployment_url: z.string().nullable(),
  origins: z.array(z.string()),
  output_hash: z.string().nullable(),
});

export async function resolveStudioEmbed(
  query: Executor,
  embedId: string,
): Promise<ResolvedEmbed | null> {
  if (!isUuid(embedId)) return null;
  const [row] = await rows(
    ResolvedRowSchema,
    query,
    sql`select * from resolve_studio_embed(${embedId}::uuid)`,
  );
  if (row === undefined) return null;
  return ResolvedEmbedSchema.parse({
    embedId: row.embed_id,
    projectId: row.project_id,
    kind: row.kind,
    origins: row.origins,
    outputHash: row.output_hash,
    deploymentUrl: row.deployment_url,
  });
}

const BodySchema = z.union([
  z.instanceof(Uint8Array),
  z
    .string()
    .regex(/^\\x(?:[0-9a-f]{2})*$/)
    .transform((hex) => Uint8Array.from(Buffer.from(hex.slice(2), "hex"))),
]);

const FileRowSchema = z.object({
  media_type: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  body: BodySchema,
});

export async function readStudioEmbedFile(
  query: Executor,
  embedId: string,
  path: string,
): Promise<BuildFile | null> {
  if (!isUuid(embedId)) return null;
  const [row] = await rows(
    FileRowSchema,
    query,
    sql`select * from read_studio_embed_file(${embedId}::uuid, ${path})`,
  );
  if (row === undefined) return null;
  return { path, mediaType: row.media_type, bytes: new Uint8Array(row.body), sha256: row.sha256 };
}

export function embedFilesJson(files: readonly BuildFile[]): string {
  return JSON.stringify(
    Object.fromEntries(
      files.map((file) => [
        file.path,
        {
          mediaType: file.mediaType,
          sha256: file.sha256,
          base64: Buffer.from(file.bytes).toString("base64"),
        },
      ]),
    ),
  );
}

export function createDbEmbedStore(db: Database, tenant: EmbedTenant): EmbedStore {
  const as = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant.userId, fn);
  const guarded = async (fn: (tx: TenantTx) => Promise<Embed | null>) => {
    try {
      const value = await as(fn);
      return value === null
        ? ({ ok: false, refusal: "not_found" } as const)
        : ({ ok: true, value } as const);
    } catch (error: unknown) {
      const refusal = embedStoreRefusal(error);
      if (refusal === null) throw error;
      return { ok: false, refusal } as const;
    }
  };
  const one = async (tx: Executor, statement: SQL) => {
    const [row] = await rows(EmbedRowSchema, tx, statement);
    return row === undefined ? null : toEmbed(row);
  };

  return {
    create(input): Promise<EmbedStoreResult<Embed>> {
      const deploymentUrl = input.deploymentUrl === null ? null : new URL(input.deploymentUrl).href;
      return guarded((tx) =>
        one(
          tx,
          sql`insert into studio_embeds
                (workspace_id, project_id, kind, version_id, deployment_url, origins, created_by)
              values (${tenant.workspaceId}::uuid, ${input.projectId}::uuid, ${input.kind},
                ${input.versionId}::uuid, ${deploymentUrl}, ${textArray(input.origins)},
                ${input.createdBy})
              returning ${COLUMNS}`,
        ),
      );
    },
    async get(embedId) {
      if (!isUuid(embedId)) return null;
      return as((tx) => one(tx, sql`select ${COLUMNS} from studio_embeds where id = ${embedId}`));
    },
    async listForProject(projectId) {
      if (!isUuid(projectId)) return [];
      const found = await as((tx) =>
        rows(
          EmbedRowSchema,
          tx,
          sql`select ${COLUMNS} from studio_embeds
              where project_id = ${projectId} and workspace_id = ${tenant.workspaceId}
              order by created_at desc
              limit 25`,
        ),
      );
      return found.map(toEmbed);
    },
    updateOrigins(embedId, origins) {
      if (!isUuid(embedId)) return Promise.resolve({ ok: false, refusal: "not_found" });
      return guarded((tx) =>
        one(
          tx,
          sql`update studio_embeds set origins = ${textArray(origins)}
              where id = ${embedId} returning ${COLUMNS}`,
        ),
      );
    },
    setStatus(embedId, status) {
      if (!isUuid(embedId)) return Promise.resolve({ ok: false, refusal: "not_found" });
      return guarded((tx) =>
        one(
          tx,
          sql`update studio_embeds set status = ${status}
              where id = ${embedId} returning ${COLUMNS}`,
        ),
      );
    },
    activate(activation) {
      if (!isUuid(activation.embedId) || !isUuid(activation.runId))
        return Promise.resolve({ ok: false, refusal: "not_found" });
      return guarded((tx) =>
        one(
          tx,
          sql`select id, workspace_id, project_id, kind, version_id, deployment_url, origins, status,
                     output_hash, created_by, created_at, updated_at
              from activate_studio_embed(${activation.embedId}::uuid, ${activation.runId}::uuid,
                ${activation.versionId}::uuid, ${activation.outputHash},
                ${embedFilesJson(activation.files)}::jsonb)`,
        ),
      );
    },
    resolvePublic(embedId) {
      return as((tx) => resolveStudioEmbed(tx, embedId));
    },
    readPublicFile(embedId, path) {
      return as((tx) => readStudioEmbedFile(tx, embedId, path));
    },
  };
}
