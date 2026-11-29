import { neon } from "@neondatabase/serverless";
import {
  decodeDatasetTable,
  ProjectSpecSchema,
  ResolvedEmbedSchema,
  type BuildFile,
  type DatasetTable,
  type DatasetTables,
  type ProjectSpec,
  type ReportReason,
  type ResolvedEmbed,
} from "@delegate/studio";
import { z } from "zod";

export const READER_ENV = "PUBLIC_READER_DATABASE_URL" as const;
export const APP_DATABASE_ENV = "DATABASE_URL" as const;
export const READER_ROLE = "delegate_public_reader" as const;
export const SET_READER_ROLE = `set local role ${READER_ROLE}`;

export interface PublicPage {
  slug: string;
  outputHash: string;
  kitVersion: string;
  createdAt: string;
  expiresAt: string;
  spec: ProjectSpec;
  datasets: DatasetTables;
}

export interface ReportOutcome {
  recorded: boolean;
  suspended: boolean;
  limited: boolean;
}

export interface LinkAccess {
  visible: boolean;
  counted: boolean;
}

export const OPEN_ACCESS: LinkAccess = { visible: true, counted: false };

export interface PublicReader {
  resolve(slug: string): Promise<PublicPage | null>;
  access(slug: string, count: boolean): Promise<LinkAccess>;
  report(input: {
    slug: string;
    reporter: string;
    reason: ReportReason;
    note?: string;
  }): Promise<ReportOutcome>;
  resolveEmbed(embedId: string): Promise<ResolvedEmbed | null>;
  readEmbedFile(embedId: string, path: string): Promise<BuildFile | null>;
  countEmbedView(input: {
    projectId: string;
    path: string;
    address: string;
    agent: string;
  }): Promise<boolean>;
}

const CountRowSchema = z.object({ recorded: z.boolean().nullable() });

export class ReaderMisconfiguredError extends Error {
  override readonly name = "ReaderMisconfiguredError";
}

const ResolvedRowSchema = z.object({
  slug: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  spec: z.unknown(),
  blobs: z.array(z.object({ sha256: z.string(), mediaType: z.string(), bytes: z.string() })),
});

const ReportRowSchema = z.object({
  recorded: z.boolean(),
  suspended: z.boolean(),
  limited: z.boolean(),
});

const PrivilegeRowSchema = z.object({ wide: z.boolean() });

const AccessRowSchema = z.object({ visible: z.boolean(), counted: z.boolean() });

const EmbedRowSchema = z.object({
  embed_id: z.uuid(),
  project_id: z.uuid(),
  kind: z.string(),
  deployment_url: z.string().nullable(),
  origins: z.array(z.string()),
  output_hash: z.string().nullable(),
});

const BodySchema = z.union([
  z.instanceof(Uint8Array),
  z
    .string()
    .regex(/^\\x(?:[0-9a-f]{2})*$/)
    .transform((hex) => new Uint8Array(Buffer.from(hex.slice(2), "hex"))),
]);

const EmbedFileRowSchema = z.object({
  media_type: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  body: BodySchema,
});

export function parseEmbedRow(row: unknown): ResolvedEmbed | null {
  const parsed = EmbedRowSchema.safeParse(row);
  if (!parsed.success) return null;
  const embed = ResolvedEmbedSchema.safeParse({
    embedId: parsed.data.embed_id,
    projectId: parsed.data.project_id,
    kind: parsed.data.kind,
    origins: parsed.data.origins,
    outputHash: parsed.data.output_hash,
    deploymentUrl: parsed.data.deployment_url,
  });
  return embed.success ? embed.data : null;
}

export function parseEmbedFileRow(path: string, row: unknown): BuildFile | null {
  const parsed = EmbedFileRowSchema.safeParse(row);
  if (!parsed.success) return null;
  return {
    path,
    mediaType: parsed.data.media_type,
    sha256: parsed.data.sha256,
    bytes: new Uint8Array(parsed.data.body),
  };
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

export function parseResolvedRow(row: unknown): PublicPage | null {
  const parsed = ResolvedRowSchema.safeParse(row);
  if (!parsed.success) return null;
  const spec = ProjectSpecSchema.safeParse(parsed.data.spec);
  if (!spec.success) return null;
  const datasets = new Map<string, DatasetTable>();
  for (const blob of parsed.data.blobs) {
    const table = decodeDatasetTable(Buffer.from(blob.bytes, "base64"));
    if (table !== null) datasets.set(blob.sha256, table);
  }
  return {
    slug: parsed.data.slug,
    outputHash: parsed.data.output_hash,
    kitVersion: parsed.data.kit_version,
    createdAt: parsed.data.created_at.toISOString(),
    expiresAt: parsed.data.expires_at.toISOString(),
    spec: spec.data,
    datasets,
  };
}

export type Query = (text: string, params: readonly unknown[]) => Promise<unknown[]>;

export function createSqlReader(query: Query): PublicReader {
  let checked: Promise<void> | null = null;
  const narrow = () =>
    (checked ??= query(
      "select (has_table_privilege('public.runs', 'SELECT') or has_table_privilege('public.studio_public_links', 'SELECT') or coalesce(has_table_privilege(to_regclass('public.studio_embeds'), 'SELECT'), false)) as wide",
      [],
    ).then((rows) => {
      if (PrivilegeRowSchema.parse(rows[0]).wide)
        throw new ReaderMisconfiguredError(
          "The public site's database role can read tables. Give it only the delegate_public_reader role.",
        );
    }));
  return {
    async resolve(slug) {
      await narrow();
      const rows = await query("select * from resolve_public_link($1)", [slug]);
      return rows.length === 0 ? null : parseResolvedRow(rows[0]);
    },
    async access(slug, count) {
      await narrow();
      const rows = await query("select * from studio_link_access($1, $2)", [slug, count]);
      const parsed = AccessRowSchema.safeParse(rows[0]);
      return parsed.success ? parsed.data : OPEN_ACCESS;
    },
    async report(input) {
      await narrow();
      const rows = await query("select * from report_public_link($1, $2, $3, $4)", [
        input.slug,
        input.reporter,
        input.reason,
        input.note ?? null,
      ]);
      return ReportRowSchema.parse(
        rows[0] ?? { recorded: false, suspended: false, limited: false },
      );
    },
    async resolveEmbed(embedId) {
      if (!isUuid(embedId)) return null;
      await narrow();
      const rows = await query("select * from resolve_studio_embed($1)", [embedId]);
      return rows.length === 0 ? null : parseEmbedRow(rows[0]);
    },
    async readEmbedFile(embedId, path) {
      if (!isUuid(embedId)) return null;
      await narrow();
      const rows = await query("select * from read_studio_embed_file($1, $2)", [embedId, path]);
      return rows.length === 0 ? null : parseEmbedFileRow(path, rows[0]);
    },
    async countEmbedView(input) {
      if (!isUuid(input.projectId)) return false;
      await narrow();
      const rows = await query(
        "select record_studio_app_view($1, 'embed', null, $2, $3, $4, null) as recorded",
        [input.projectId, input.path, input.address, input.agent.slice(0, 300)],
      );
      return CountRowSchema.safeParse(rows[0]).data?.recorded === true;
    },
  };
}

export interface Statement {
  text: string;
  params: readonly unknown[];
}

export type Transaction = (statements: readonly Statement[]) => Promise<unknown[][]>;

export function readerRoleQuery(transaction: Transaction): Query {
  return async (text, params) => {
    const results = await transaction([
      { text: SET_READER_ROLE, params: [] },
      { text, params },
    ]);
    return results[1] ?? [];
  };
}

export function createNeonRoleReader(connectionString: string): PublicReader {
  const sql = neon(z.url().parse(connectionString));
  return createSqlReader(
    readerRoleQuery(async (statements) => {
      const results = await sql.transaction((txn) =>
        statements.map((statement) => txn.query(statement.text, [...statement.params])),
      );
      return results as unknown[][];
    }),
  );
}

export function createNeonReader(connectionString: string): PublicReader {
  const sql = neon(z.url().parse(connectionString));
  return createSqlReader(async (text, params) => {
    const rows = await sql.query(text, [...params]);
    return rows as unknown[];
  });
}
