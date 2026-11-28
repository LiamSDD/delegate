import { neon } from "@neondatabase/serverless";
import {
  decodeDatasetTable,
  ProjectSpecSchema,
  type DatasetTable,
  type DatasetTables,
  type ProjectSpec,
  type ReportReason,
} from "@delegate/studio";
import { z } from "zod";

export const READER_ENV = "PUBLIC_READER_DATABASE_URL" as const;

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

export interface PublicReader {
  resolve(slug: string): Promise<PublicPage | null>;
  report(input: {
    slug: string;
    reporter: string;
    reason: ReportReason;
    note?: string;
  }): Promise<ReportOutcome>;
}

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
      "select (has_table_privilege('public.runs', 'SELECT') or has_table_privilege('public.studio_public_links', 'SELECT')) as wide",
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
  };
}

export function createNeonReader(connectionString: string): PublicReader {
  const sql = neon(z.url().parse(connectionString));
  return createSqlReader(async (text, params) => {
    const rows = await sql.query(text, [...params]);
    return rows as unknown[];
  });
}
