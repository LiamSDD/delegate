import { withTenant } from "@delegate/db";
import {
  AttachmentImageMediaTypeSchema,
  AttachmentSchema,
  StudioAttachmentInputSchema,
  type AttachmentImageStore,
  type StudioAttachmentInput,
} from "@delegate/studio";
import { sql } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "../../db";
import type { Extraction } from "./extract";

export const ATTACHMENT_STORE_LIMITS = {
  liveRows: 30,
  liveBytes: 30 * 1024 * 1024,
} as const;

export const ATTACHMENT_STORE_COPY = {
  full: "This workspace holds too many attached files right now. Send or remove some, or try again tomorrow.",
  missing:
    "An attached file is no longer held (files are kept for a day before a request is sent). Attach it again.",
} as const;

export interface AttachmentScope {
  workspaceId: string;
  userId: string;
}

const bytes = z
  .custom<Uint8Array>((value) => value instanceof Uint8Array)
  .transform((value) => new Uint8Array(value));

const UsageRow = z.object({ rows: z.coerce.number(), bytes: z.coerce.number() });
const AttachmentRow = z.object({
  sha256: z.string(),
  attachment: z.unknown(),
  text: z.string().nullable(),
});
const ImageRow = z.object({ media_type: z.string(), bytes });

type Saved = { ok: true } | { ok: false; reason: "full" };

export async function saveAttachment(
  app: AppDatabase,
  scope: AttachmentScope,
  extraction: Extract<Extraction, { ok: true }>,
): Promise<Saved> {
  const attachment = AttachmentSchema.parse(extraction.attachment);
  const image = extraction.image;
  return withTenant(app.db, scope.userId, async (tx) => {
    await tx.execute(
      sql`delete from studio_attachments
          where workspace_id = ${scope.workspaceId}::uuid and expires_at <= now()`,
    );
    const usage = UsageRow.parse(
      z.object({ rows: z.array(z.unknown()) }).parse(
        await tx.execute(
          sql`select count(*) as rows, coalesce(sum(size), 0) as bytes from studio_attachments
                where workspace_id = ${scope.workspaceId}::uuid and sha256 <> ${attachment.sha256}`,
        ),
      ).rows[0],
    );
    const size = image?.bytes.byteLength ?? 0;
    if (
      usage.rows >= ATTACHMENT_STORE_LIMITS.liveRows ||
      usage.bytes + size > ATTACHMENT_STORE_LIMITS.liveBytes
    )
      return { ok: false, reason: "full" };
    await tx.execute(
      sql`insert into studio_attachments
            (workspace_id, sha256, attachment, text, media_type, bytes, size, created_by)
          values (${scope.workspaceId}::uuid, ${attachment.sha256}, ${JSON.stringify(attachment)}::jsonb,
                  ${extraction.text ?? null}, ${image?.mediaType ?? null},
                  ${image === undefined ? null : Buffer.from(image.bytes)}, ${size}, ${scope.userId})
          on conflict (workspace_id, sha256) do update set
            attachment = excluded.attachment,
            text = excluded.text,
            media_type = excluded.media_type,
            bytes = excluded.bytes,
            size = excluded.size,
            created_at = now(),
            expires_at = now() + interval '1 day'`,
    );
    return { ok: true };
  });
}

export type LoadedAttachments =
  { ok: true; files: StudioAttachmentInput[] } | { ok: false; missing: string[] };

export async function loadAttachments(
  app: AppDatabase,
  scope: AttachmentScope,
  refs: readonly string[],
): Promise<LoadedAttachments> {
  if (refs.length === 0) return { ok: true, files: [] };
  const found = await withTenant(
    app.db,
    scope.userId,
    async (tx) =>
      z.object({ rows: z.array(AttachmentRow) }).parse(
        await tx.execute(
          sql`select sha256, attachment, text from studio_attachments
              where workspace_id = ${scope.workspaceId}::uuid and expires_at > now()
                and sha256 in (${sql.join(
                  refs.map((ref) => sql`${ref}`),
                  sql`, `,
                )})`,
        ),
      ).rows,
  );
  const byHash = new Map(found.map((row) => [row.sha256, row]));
  const missing = refs.filter((ref) => !byHash.has(ref));
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    files: refs.map((ref) => {
      const row = byHash.get(ref);
      const attachment = AttachmentSchema.parse(row?.attachment);
      return StudioAttachmentInputSchema.parse({
        ...attachment,
        ...(row?.text === null || row?.text === undefined ? {} : { text: row.text }),
      });
    }),
  };
}

export function attachmentImages(app: AppDatabase, scope: AttachmentScope): AttachmentImageStore {
  return {
    async image(sha256) {
      if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
      const [row] = await withTenant(
        app.db,
        scope.userId,
        async (tx) =>
          z.object({ rows: z.array(ImageRow) }).parse(
            await tx.execute(
              sql`select media_type, bytes from studio_attachments
                  where workspace_id = ${scope.workspaceId}::uuid and sha256 = ${sha256}
                    and bytes is not null and expires_at > now()`,
            ),
          ).rows,
      );
      if (row === undefined) return null;
      const mediaType = AttachmentImageMediaTypeSchema.safeParse(row.media_type);
      return mediaType.success ? { mediaType: mediaType.data, bytes: row.bytes } : null;
    },
  };
}
