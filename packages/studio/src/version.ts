import { z } from "zod";

import { ArchetypeSchema, KitVersionSchema, Sha256Schema, SlugSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";
import {
  GenerationModeSchema,
  PagePathSchema,
  ProjectSpecSchema,
  RequirementSchema,
  UnsupportedRequestSchema,
} from "./spec";

export const FILE_PATH_PATTERN = /^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))[a-z0-9][a-z0-9._/-]{0,119}$/;
export const FilePathSchema = z.string().regex(FILE_PATH_PATTERN);

export const FILE_MEDIA_TYPES = [
  "text/html; charset=utf-8",
  "text/css; charset=utf-8",
  "text/javascript; charset=utf-8",
  "application/json; charset=utf-8",
  "text/markdown; charset=utf-8",
  "text/plain; charset=utf-8",
  "text/csv; charset=utf-8",
] as const;
export const FileMediaTypeSchema = z.enum(FILE_MEDIA_TYPES);
export type FileMediaType = z.infer<typeof FileMediaTypeSchema>;

export const EXECUTABLE_MEDIA_TYPES: readonly FileMediaType[] = ["text/javascript; charset=utf-8"];

export const ProjectFileSchema = z.strictObject({
  path: FilePathSchema,
  mediaType: FileMediaTypeSchema,
  encoding: z.enum(["utf8", "base64"]),
  content: z.string(),
  sha256: Sha256Schema,
  bytes: z.number().int().nonnegative(),
});
export type ProjectFile = z.infer<typeof ProjectFileSchema>;

export const FileEntrySchema = ProjectFileSchema.omit({ content: true, encoding: true });
export type FileEntry = z.infer<typeof FileEntrySchema>;

export const EXPORT_ONLY_PATHS = [
  "site.json",
  "README.md",
  "delegate.json",
  "delegate-ai.json",
] as const;

export function isExportOnlyPath(path: string): boolean {
  return (EXPORT_ONLY_PATHS as readonly string[]).includes(path);
}

export function servedFiles<T extends { path: string }>(files: readonly T[]): T[] {
  return files.filter((file) => !isExportOnlyPath(file.path));
}

export const ProjectManifestSchema = z.strictObject({
  projectId: z.uuid(),
  kitVersion: KitVersionSchema,
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  exportHash: Sha256Schema.nullable(),
  target: z.enum(["preview", "export"]),
  files: z.array(FileEntrySchema).min(1).max(STUDIO_LIMITS.outputFiles),
  pages: z
    .array(
      z.strictObject({
        pageId: SlugSchema,
        path: PagePathSchema,
        file: FilePathSchema,
        title: z.string().min(1).max(80),
      }),
    )
    .max(STUDIO_LIMITS.pages),
  executable: z.array(z.strictObject({ path: FilePathSchema, sha256: Sha256Schema })).max(8),
  totalBytes: z.number().int().nonnegative().max(STUDIO_LIMITS.outputBytes),
});
export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

export const VERSION_STATUSES = ["scaffold", "checked", "partial"] as const;
export const VersionStatusSchema = z.enum(VERSION_STATUSES);
export type VersionStatus = z.infer<typeof VersionStatusSchema>;

export const CheckSummarySchema = z.strictObject({
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  warned: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type CheckSummary = z.infer<typeof CheckSummarySchema>;

const FillCountsSchema = z.strictObject({
  total: z.number().int().nonnegative(),
  model: z.number().int().nonnegative(),
  default: z.number().int().nonnegative(),
  user: z.number().int().nonnegative(),
  sample: z.number().int().nonnegative(),
});

export const VersionSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  number: z.number().int().nonnegative(),
  parentVersionId: z.uuid().nullable(),
  runId: z.uuid(),
  label: z.string().trim().min(1).max(120),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  mode: GenerationModeSchema,
  status: VersionStatusSchema,
  blocks: FillCountsSchema,
  checks: CheckSummarySchema.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type Version = z.infer<typeof VersionSchema>;

export const VersionWithSpecSchema = VersionSchema.extend({ spec: ProjectSpecSchema });
export type VersionWithSpec = z.infer<typeof VersionWithSpecSchema>;

export const PROJECT_STATUSES = ["active", "archived"] as const;

export const ProjectSchema = z.strictObject({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string().trim().min(1).max(STUDIO_LIMITS.nameChars),
  archetype: ArchetypeSchema,
  status: z.enum(PROJECT_STATUSES),
  headVersionId: z.uuid().nullable(),
  activeRunId: z.uuid().nullable(),
  versions: z.number().int().nonnegative(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const StudioVersionArtifactSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  number: z.number().int().nonnegative(),
  parentVersionId: z.uuid().nullable(),
  name: z.string().min(1).max(STUDIO_LIMITS.nameChars),
  archetype: ArchetypeSchema,
  label: z.string().min(1).max(120),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  mode: GenerationModeSchema,
  status: VersionStatusSchema,
  pages: z
    .array(
      z.strictObject({
        id: SlugSchema,
        path: PagePathSchema,
        title: z.string().min(1).max(80),
        blocks: z.number().int().nonnegative(),
      }),
    )
    .max(STUDIO_LIMITS.pages),
  blocks: FillCountsSchema,
  requirements: z.array(RequirementSchema).max(STUDIO_LIMITS.requirements),
  unsupported: z.array(UnsupportedRequestSchema).max(STUDIO_LIMITS.requirements),
  checks: CheckSummarySchema.nullable(),
  usage: z.strictObject({
    modelCalls: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    yields: z.number().int().nonnegative(),
    fixRounds: z.number().int().nonnegative(),
  }),
  studioPath: z.string().regex(/^\/studio\/[0-9a-f-]{36}\?version=[0-9a-f-]{36}$/),
});
export type StudioVersionArtifact = z.infer<typeof StudioVersionArtifactSchema>;

export function studioPath(projectId: string, versionId?: string): string {
  return versionId === undefined
    ? `/studio/${projectId}`
    : `/studio/${projectId}?version=${versionId}`;
}

export const PREVIEW_TOKEN_TTL_SECONDS = 15 * 60;

export const PreviewClaimsSchema = z.strictObject({
  v: z.literal(1),
  projectId: z.uuid(),
  versionId: z.uuid(),
  workspaceId: z.uuid(),
  userId: z.uuid(),
  expiresAt: z.number().int().positive(),
  runId: z.uuid().optional(),
});
export type PreviewClaims = z.infer<typeof PreviewClaimsSchema>;

export const PREVIEW_TOKEN_PATTERN = /^v1\.[A-Za-z0-9_-]{20,600}\.[A-Za-z0-9_-]{43}$/;

export const PreviewBundleSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  token: z.string().regex(PREVIEW_TOKEN_PATTERN),
  basePath: z.string().regex(/^\/api\/studio\/preview\/[A-Za-z0-9._-]+\/$/),
  entry: FilePathSchema,
  pages: ProjectManifestSchema.shape.pages,
  outputHash: Sha256Schema,
  expiresAt: z.iso.datetime({ offset: true }),
});
export type PreviewBundle = z.infer<typeof PreviewBundleSchema>;

export const HostedBundleSchema = z.strictObject({
  slug: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  basePath: z.string().regex(/^\/api\/studio\/content\/[A-Za-z0-9_-]{22}\/$/),
  entry: FilePathSchema,
  pages: ProjectManifestSchema.shape.pages,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  expiresAt: z.iso.datetime({ offset: true }),
});
export type HostedBundle = z.infer<typeof HostedBundleSchema>;

export const FrameSourceSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("preview"), bundle: PreviewBundleSchema }),
  z.strictObject({ mode: z.literal("hosted"), bundle: HostedBundleSchema }),
]);
export type FrameSource = z.infer<typeof FrameSourceSchema>;

export function previewBasePath(token: string): string {
  return `/api/studio/preview/${token}/`;
}

export function hostedBasePath(slug: string): string {
  return `/api/studio/content/${slug}/`;
}
