import { z } from "zod";

import { AttachmentRefsSchema, RunFilesUsedSchema } from "./attachments";
import { VerificationReportSchema } from "./checks";
import { CodeProjectSummarySchema } from "./code";
import { CSV_UPLOAD_LIMITS } from "./datasets";
import { StudioPlanSchema } from "./guidance";
import { ArchetypeSchema, Sha256Schema, SlugSchema } from "./ids";
import { STUDIO_LIMITS, STUDIO_RETENTION } from "./limits";
import { ATTACHMENTS_NEED_REQUEST, CHANGE_KIND_ERROR, exactlyOneChange } from "./mission";
import { SpecOpSchema } from "./ops";
import { PublicationSchema } from "./ship";
import { DatasetSchema, ProjectSpecSchema } from "./spec";
import {
  PreviewBundleSchema,
  ProjectManifestSchema,
  ProjectSchema,
  VersionSchema,
} from "./version";

export const STUDIO_API = {
  projects: "/api/studio/projects",
  project: (projectId: string) => `/api/studio/projects/${projectId}`,
  changes: (projectId: string) => `/api/studio/projects/${projectId}/changes`,
  branch: (projectId: string) => `/api/studio/projects/${projectId}/branch`,
  datasets: (projectId: string) => `/api/studio/projects/${projectId}/datasets`,
  version: (projectId: string, versionId: string) =>
    `/api/studio/projects/${projectId}/versions/${versionId}`,
  probe: (projectId: string, versionId: string) =>
    `/api/studio/projects/${projectId}/versions/${versionId}/probe`,
  export: (projectId: string) => `/api/studio/projects/${projectId}/export`,
  ship: (projectId: string) => `/api/studio/projects/${projectId}/ship`,
  shipDecision: (runId: string) => `/api/studio/ship/${runId}/decision`,
  aiKeys: (projectId: string) => `/api/studio/projects/${projectId}/ai-keys`,
  report: (slug: string) => `/api/studio/publications/${slug}/report`,
  publication: (slug: string) => `/api/studio/publications/${slug}`,
  attachments: "/api/studio/attachments",
} as const;

export const STUDIO_API_ERROR_CODES = [
  "not_available",
  "hosting_not_connected",
  "hosting_not_set_up",
  "hosting_refused",
  "not_implemented",
  "forbidden_origin",
  "invalid_request",
  "not_found",
  "rate_limited",
  "limit_reached",
  "storage_full",
  "run_active",
  "unchanged",
  "not_authorised",
  "internal",
  "sandbox_quota",
  "sandbox_unavailable",
  "public_origin_unset",
  "scan_blocked",
  "embed_limit",
  "embed_revoked",
  "static_only",
  "deployment_url_invalid",
  "deployment_url_private",
  "deployment_url_not_https",
] as const;
export const StudioApiErrorCodeSchema = z.enum(STUDIO_API_ERROR_CODES);
export type StudioApiErrorCode = z.infer<typeof StudioApiErrorCodeSchema>;

export const StudioApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: StudioApiErrorCodeSchema,
    message: z.string().min(1),
    issues: z.array(z.string()).optional(),
  }),
});

export const CsvUploadSchema = z.strictObject({
  name: z.string().trim().min(1).max(CSV_UPLOAD_LIMITS.nameChars),
  text: z.string().min(1).max(CSV_UPLOAD_LIMITS.bytes),
});
export type CsvUpload = z.infer<typeof CsvUploadSchema>;

export const DatasetUploadedSchema = z.strictObject({ dataset: DatasetSchema });
export type DatasetUploaded = z.infer<typeof DatasetUploadedSchema>;

export const BranchProjectRequestSchema = z.strictObject({ versionId: z.uuid() });
export type BranchProjectRequest = z.infer<typeof BranchProjectRequestSchema>;

export const CreateProjectRequestSchema = z.strictObject({
  brief: z.string().trim().min(3).max(STUDIO_LIMITS.briefChars),
  archetype: ArchetypeSchema.optional(),
  fromRunId: z.uuid().optional(),
  csv: CsvUploadSchema.optional(),
  attachments: AttachmentRefsSchema.optional(),
  plan: StudioPlanSchema.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const CreateChangeRequestSchema = z
  .strictObject({
    parentVersionId: z.uuid(),
    request: z.string().trim().min(1).max(STUDIO_LIMITS.changeRequestChars).optional(),
    ops: z.array(SpecOpSchema).min(1).max(STUDIO_LIMITS.directEditOps).optional(),
    restoreVersionId: z.uuid().optional(),
    target: z.strictObject({ pageId: SlugSchema, blockId: SlugSchema.optional() }).optional(),
    attachments: AttachmentRefsSchema.optional(),
    plan: StudioPlanSchema.optional(),
  })
  .refine(exactlyOneChange, { error: CHANGE_KIND_ERROR })
  .refine((change) => change.attachments === undefined || change.request !== undefined, {
    error: ATTACHMENTS_NEED_REQUEST,
  });
export type CreateChangeRequest = z.infer<typeof CreateChangeRequestSchema>;

export const STUDIO_TIERS = ["guest", "connected", "member"] as const;
export const StudioTierSchema = z.enum(STUDIO_TIERS);
export type StudioTier = z.infer<typeof StudioTierSchema>;

export function tierLimits(tier: StudioTier): { projects: number; versionsPerProject: number } {
  if (tier === "guest") return STUDIO_RETENTION.guest;
  return tier === "connected" ? STUDIO_RETENTION.connected : STUDIO_RETENTION.selfHosted;
}

const usage = z.strictObject({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
});

export const StudioAllowanceSchema = z.strictObject({
  tier: StudioTierSchema,
  projects: usage,
  storageFull: z.boolean(),
  canPublish: z.boolean(),
  githubLogin: z.string().min(1).max(39).nullable(),
});
export type StudioAllowance = z.infer<typeof StudioAllowanceSchema>;

export const ACTIVE_RUN_STATUSES = [
  "planning",
  "awaiting_plan_approval",
  "running",
  "awaiting_approval",
] as const;

export const ProjectViewSchema = z.strictObject({
  project: ProjectSchema,
  head: VersionSchema.nullable(),
  versions: z.array(VersionSchema).max(STUDIO_RETENTION.connected.versionsPerProject),
  versionLimit: z.number().int().positive(),
  activeRun: z.strictObject({ runId: z.uuid(), status: z.enum(ACTIVE_RUN_STATUSES) }).nullable(),
  preview: PreviewBundleSchema.nullable(),
  publications: z.array(PublicationSchema).max(20),
  allowance: StudioAllowanceSchema,
  filesUsed: z
    .array(RunFilesUsedSchema)
    .max(STUDIO_RETENTION.connected.versionsPerProject)
    .optional(),
});
export type ProjectView = z.infer<typeof ProjectViewSchema>;

export const ProjectCardSchema = z.strictObject({
  previewPath: z.string().startsWith("/").max(2048).nullable(),
  brand: z
    .strictObject({
      initials: z.string().min(1).max(8),
      accent: z.string().regex(/^#[0-9a-f]{6}$/i),
      accentFg: z.string().regex(/^#[0-9a-f]{6}$/i),
    })
    .nullable(),
});
export type ProjectCard = z.infer<typeof ProjectCardSchema>;

export const CODE_PROJECT_LIST_MAX = 20;

export const CodeProjectListSchema = z.strictObject({
  projects: z
    .array(
      CodeProjectSummarySchema.extend({
        previewPath: z.string().startsWith("/").max(2048).nullable(),
      }),
    )
    .max(CODE_PROJECT_LIST_MAX),
  used: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
});
export type CodeProjectList = z.infer<typeof CodeProjectListSchema>;

export const ProjectListSchema = z.strictObject({
  projects: z.array(ProjectSchema).max(50),
  allowance: StudioAllowanceSchema,
  cards: z.record(z.uuid(), ProjectCardSchema).optional(),
  code: CodeProjectListSchema.optional(),
});
export type ProjectList = z.infer<typeof ProjectListSchema>;

export const ProjectStartedSchema = z.strictObject({
  projectId: z.uuid(),
  runId: z.uuid(),
  scaffoldVersionId: z.uuid(),
  view: ProjectViewSchema,
});
export type ProjectStarted = z.infer<typeof ProjectStartedSchema>;

export const ChangeStartedSchema = z.strictObject({ projectId: z.uuid(), runId: z.uuid() });
export type ChangeStarted = z.infer<typeof ChangeStartedSchema>;

export const VersionViewSchema = z.strictObject({
  version: VersionSchema,
  spec: ProjectSpecSchema,
  manifest: ProjectManifestSchema,
  report: VerificationReportSchema.nullable(),
  preview: PreviewBundleSchema,
});
export type VersionView = z.infer<typeof VersionViewSchema>;

export const StartShipRequestSchema = z.discriminatedUnion("target", [
  z.strictObject({
    target: z.literal("share"),
    versionId: z.uuid(),
    expiresInDays: z.number().int().min(1).max(STUDIO_RETENTION.publication.maxDays).optional(),
  }),
  z.strictObject({
    target: z.literal("pull_request"),
    versionId: z.uuid(),
    repo: z.string().min(3).max(140),
    base: z.string().min(1).max(200).optional(),
    directory: z.string().min(1).max(120).optional(),
  }),
]);
export type StartShipRequest = z.infer<typeof StartShipRequestSchema>;

export const ShipStartedSchema = z.strictObject({ projectId: z.uuid(), runId: z.uuid() });

export const StudioShipDecisionRequestSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  specHash: Sha256Schema,
  reason: z.string().trim().min(1).max(500).optional(),
});
export type StudioShipDecisionRequest = z.infer<typeof StudioShipDecisionRequestSchema>;
