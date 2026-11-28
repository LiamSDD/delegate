import {
  PublicLinkSchema,
  type PublicLink,
  type PublicLinkRefusal,
  type PublicLinkStoreResult,
  type ReportReason,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

export const STUDIO_PUBLIC_MIGRATION = "0017_studio_public" as const;

export const PUBLIC_READER_ROLE = "delegate_public_reader" as const;

export const PUBLIC_READER_FUNCTIONS = [
  "resolve_public_link(text)",
  "report_public_link(text, text, text, text)",
] as const;

export function isDbPublicLinkStoreReady(): boolean {
  return true;
}

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

const LinkRowSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  project_id: z.uuid(),
  version_id: z.uuid(),
  workspace_id: z.uuid(),
  spec_hash: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  run_id: z.uuid(),
  status: z.string(),
  reports: z.coerce.number().int(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
});

export const ResolvedLinkRowSchema = z.object({
  link_id: z.uuid(),
  slug: z.string(),
  project_id: z.uuid(),
  version_id: z.uuid(),
  workspace_id: z.uuid(),
  spec_hash: z.string(),
  output_hash: z.string(),
  kit_version: z.string(),
  run_id: z.uuid(),
  reports: z.coerce.number().int(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  spec: z.unknown(),
  blobs: z.array(z.object({ sha256: z.string(), mediaType: z.string(), bytes: z.string() })),
});
export type ResolvedLinkRow = z.infer<typeof ResolvedLinkRowSchema>;

async function rows<T extends z.ZodType>(row: T, query: Executor, statement: SQL) {
  const result = await query.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

export function toPublicLink(row: z.infer<typeof LinkRowSchema>): PublicLink {
  return PublicLinkSchema.parse({
    id: row.id,
    slug: row.slug,
    projectId: row.project_id,
    versionId: row.version_id,
    workspaceId: row.workspace_id,
    specHash: row.spec_hash,
    outputHash: row.output_hash,
    kitVersion: row.kit_version,
    runId: row.run_id,
    status: row.status,
    reports: row.reports,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  });
}

export function resolvedToPublicLink(row: ResolvedLinkRow): PublicLink {
  return toPublicLink({
    id: row.link_id,
    slug: row.slug,
    project_id: row.project_id,
    version_id: row.version_id,
    workspace_id: row.workspace_id,
    spec_hash: row.spec_hash,
    output_hash: row.output_hash,
    kit_version: row.kit_version,
    run_id: row.run_id,
    status: "live",
    reports: row.reports,
    created_at: row.created_at,
    expires_at: row.expires_at,
  });
}

const REFUSALS: readonly (readonly [RegExp, PublicLinkRefusal])[] = [
  [/2 live links per guest/, "guest_live_limit"],
  [/3 live links per address/, "address_live_limit"],
  [/300 live links in all/, "global_live_limit"],
  [/public link quota reached/, "quota"],
  [/was taken down/, "suspended_project"],
  [/only a kit version/, "not_kit_version"],
  [/passing safety scan|already used/, "not_approved"],
  [/visitor address is not known/, "quota"],
  [/studio project not found|archived or expired|expires too soon/, "not_found"],
];

function messages(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

export function publicLinkRefusal(error: unknown): PublicLinkRefusal | null {
  const text = messages(error);
  return REFUSALS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

export interface PublishPublicLinkInput {
  projectId: string;
  versionId: string;
  runId: string;
  specHash: string;
  outputHash: string;
  kitVersion: string;
  scannerVersion: string;
  slug: string;
  address: string;
}

export function publishPublicLinkSql(input: PublishPublicLinkInput): SQL {
  return sql`select * from publish_public_link(${input.projectId}::uuid, ${input.versionId}::uuid, ${input.runId}::uuid, ${input.specHash}, ${input.outputHash}, ${input.kitVersion}, ${input.scannerVersion}, ${input.slug}, ${input.address})`;
}

export type InTenant = <T>(work: (tx: Executor) => Promise<T>) => Promise<T>;

export async function publishPublicLink(
  inTenant: InTenant,
  input: PublishPublicLinkInput,
): Promise<PublicLinkStoreResult<PublicLink>> {
  try {
    const [row] = await inTenant((tx) => rows(LinkRowSchema, tx, publishPublicLinkSql(input)));
    return row === undefined
      ? { ok: false, refusal: "not_found" }
      : { ok: true, value: toPublicLink(row) };
  } catch (error: unknown) {
    const refusal = publicLinkRefusal(error);
    if (refusal === null) throw error;
    return { ok: false, refusal };
  }
}

export async function resolvePublicLinkRow(
  query: Executor,
  slug: string,
): Promise<ResolvedLinkRow | null> {
  const [row] = await rows(
    ResolvedLinkRowSchema,
    query,
    sql`select * from resolve_public_link(${slug})`,
  );
  return row ?? null;
}

const ReportRowSchema = z.object({
  recorded: z.boolean(),
  suspended: z.boolean(),
  limited: z.boolean(),
});

export async function reportPublicLink(
  query: Executor,
  input: { slug: string; reporter: string; reason: ReportReason; note?: string },
): Promise<z.infer<typeof ReportRowSchema>> {
  const [row] = await rows(
    ReportRowSchema,
    query,
    sql`select * from report_public_link(${input.slug}, ${input.reporter}, ${input.reason}, ${input.note ?? null})`,
  );
  return row ?? { recorded: false, suspended: false, limited: false };
}

export async function removePublicLink(tx: Executor, linkId: string): Promise<boolean> {
  if (!z.uuid().safeParse(linkId).success) return false;
  const [row] = await rows(
    z.object({ removed: z.boolean() }),
    tx,
    sql`select remove_public_link(${linkId}::uuid) as removed`,
  );
  return row?.removed ?? false;
}

export async function listPublicLinks(tx: Executor, projectId: string): Promise<PublicLink[]> {
  if (!z.uuid().safeParse(projectId).success) return [];
  const found = await rows(
    LinkRowSchema,
    tx,
    sql`select id, slug, project_id, version_id, workspace_id, spec_hash, output_hash, kit_version,
               run_id, case when status = 'live' and expires_at <= now() then 'expired' else status end as status,
               reports, created_at, expires_at
        from studio_public_links
        where project_id = ${projectId}::uuid
        order by created_at desc
        limit 20`,
  );
  return found.map(toPublicLink);
}

export async function takedownPublicLink(
  query: Executor,
  slug: string,
  reason: string,
): Promise<boolean> {
  const [row] = await rows(
    z.object({ done: z.boolean() }),
    query,
    sql`select takedown_public_link(${slug}, ${reason}) as done`,
  );
  return row?.done ?? false;
}

export async function restorePublicLink(query: Executor, slug: string): Promise<boolean> {
  const [row] = await rows(
    z.object({ done: z.boolean() }),
    query,
    sql`select restore_public_link(${slug}) as done`,
  );
  return row?.done ?? false;
}

export async function sweepPublicLinks(
  query: Executor,
): Promise<{ expired: number; deleted: number }> {
  const [row] = await rows(
    z.object({ expired_links: z.coerce.number(), deleted_links: z.coerce.number() }),
    query,
    sql`select * from run_public_link_sweep()`,
  );
  return { expired: row?.expired_links ?? 0, deleted: row?.deleted_links ?? 0 };
}
