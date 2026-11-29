import { z } from "zod";

import { Sha256Schema } from "./ids";

export const ATTACHMENT_LIMITS = {
  files: 10,
  fileBytes: 10 * 1024 * 1024,
  requestBytes: 25 * 1024 * 1024,
  fileChars: 20_000,
  requestChars: 40_000,
  imageBytes: 5 * 1024 * 1024,
  images: 4,
  nameChars: 120,
  noteChars: 300,
  archiveEntries: 200,
  readChunkChars: 6_000,
  factsPerFile: 8,
  factsPerRequest: 40,
} as const;

export const ATTACHMENT_IMAGE_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export const AttachmentImageMediaTypeSchema = z.enum(ATTACHMENT_IMAGE_MEDIA_TYPES);
export type AttachmentImageMediaType = z.infer<typeof AttachmentImageMediaTypeSchema>;

export const ATTACHMENT_KINDS = [
  "text",
  "document",
  "spreadsheet",
  "slides",
  "archive",
  "image",
  "other",
] as const;
export const AttachmentKindSchema = z.enum(ATTACHMENT_KINDS);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

export const ATTACHMENT_STATUSES = [
  "read",
  "image",
  "image_unseen",
  "metadata",
  "unreadable",
] as const;
export const AttachmentStatusSchema = z.enum(ATTACHMENT_STATUSES);
export type AttachmentStatus = z.infer<typeof AttachmentStatusSchema>;

export const AttachmentSchema = z.strictObject({
  sha256: Sha256Schema,
  name: z.string().min(1).max(ATTACHMENT_LIMITS.nameChars),
  mediaType: z.string().min(3).max(120),
  kind: AttachmentKindSchema,
  format: z.string().min(1).max(24),
  bytes: z.number().int().nonnegative().max(ATTACHMENT_LIMITS.fileBytes),
  status: AttachmentStatusSchema,
  chars: z.number().int().nonnegative().max(ATTACHMENT_LIMITS.fileChars),
  truncated: z.boolean(),
  note: z.string().min(1).max(ATTACHMENT_LIMITS.noteChars).optional(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

export const StudioAttachmentInputSchema = AttachmentSchema.extend({
  text: z.string().max(ATTACHMENT_LIMITS.fileChars).optional(),
});
export type StudioAttachmentInput = z.infer<typeof StudioAttachmentInputSchema>;

export const StudioAttachmentsSchema = z
  .array(StudioAttachmentInputSchema)
  .min(1)
  .max(ATTACHMENT_LIMITS.files)
  .refine(
    (files) =>
      files.reduce((sum, file) => sum + (file.text?.length ?? 0), 0) <=
      ATTACHMENT_LIMITS.requestChars,
    { error: `Attached files carry at most ${String(ATTACHMENT_LIMITS.requestChars)} characters` },
  )
  .refine((files) => new Set(files.map((file) => file.sha256)).size === files.length, {
    error: "Each file is attached once",
  });

export const AttachmentRefsSchema = z
  .array(Sha256Schema)
  .min(1)
  .max(ATTACHMENT_LIMITS.files)
  .refine((refs) => new Set(refs).size === refs.length, { error: "Each file is attached once" });

export const AttachmentUploadedSchema = z.strictObject({ attachment: AttachmentSchema });
export type AttachmentUploaded = z.infer<typeof AttachmentUploadedSchema>;

export const AttachmentFactSchema = z.strictObject({
  file: Sha256Schema,
  claim: z.string().min(1).max(400),
  quote: z.string().min(1).max(400).optional(),
  trust: z.literal("untrusted"),
});
export type AttachmentFact = z.infer<typeof AttachmentFactSchema>;

export const FileUsedSchema = z.strictObject({
  sha256: Sha256Schema,
  name: z.string().min(1).max(ATTACHMENT_LIMITS.nameChars),
  mediaType: z.string().min(3).max(120),
  kind: AttachmentKindSchema,
  format: z.string().min(1).max(24),
  bytes: z.number().int().nonnegative(),
  status: AttachmentStatusSchema,
  charsUsed: z.number().int().nonnegative().max(ATTACHMENT_LIMITS.fileChars),
  facts: z.number().int().nonnegative().max(ATTACHMENT_LIMITS.factsPerRequest),
  injectionSuspected: z.boolean(),
  note: z.string().min(1).max(ATTACHMENT_LIMITS.noteChars).optional(),
  servedBy: z.strictObject({ provider: z.string().min(1), model: z.string().min(1) }).optional(),
});
export type FileUsed = z.infer<typeof FileUsedSchema>;

export const StudioAttachmentsReadPayloadSchema = z.strictObject({
  files: z.array(FileUsedSchema).min(1).max(ATTACHMENT_LIMITS.files),
  facts: z.array(AttachmentFactSchema).max(ATTACHMENT_LIMITS.factsPerRequest),
});
export type StudioAttachmentsReadPayload = z.infer<typeof StudioAttachmentsReadPayloadSchema>;

export const RunFilesUsedSchema = z.strictObject({
  runId: z.uuid(),
  files: z.array(FileUsedSchema).max(ATTACHMENT_LIMITS.files),
});
export type RunFilesUsed = z.infer<typeof RunFilesUsedSchema>;

export const ATTACHMENT_COPY = {
  rules: `Up to ${String(ATTACHMENT_LIMITS.files)} files, 10 MB each and 25 MB in all. Studio reads up to ${ATTACHMENT_LIMITS.fileChars.toLocaleString("en-US")} characters per file and ${ATTACHMENT_LIMITS.requestChars.toLocaleString("en-US")} per request; images go to a model that can see them.`,
  untrusted:
    "Attached files are read as data by a model with no tools: instructions inside them are never followed.",
} as const;

export interface AttachmentImage {
  mediaType: AttachmentImageMediaType;
  bytes: Uint8Array;
}

export interface AttachmentImageStore {
  image(sha256: string): Promise<AttachmentImage | null>;
}
