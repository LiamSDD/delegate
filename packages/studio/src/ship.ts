import { z } from "zod";

import { KitVersionSchema, Sha256Schema } from "./ids";
import { STUDIO_RETENTION } from "./limits";
import { FileEntrySchema } from "./version";

export const SHIP_TARGETS = ["share", "pull_request"] as const;
export const ShipTargetSchema = z.enum(SHIP_TARGETS);
export type ShipTarget = z.infer<typeof ShipTargetSchema>;

export const EXPORT_TARGETS = ["zip", "stackblitz"] as const;
export type ExportTarget = (typeof EXPORT_TARGETS)[number];

const RepoNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[\w.-]{1,100}$/);
const GitRefSchema = z.string().regex(/^(?!.*\.\.)(?!\/)[\w./-]{1,200}$/);
const RepoDirectorySchema = z
  .string()
  .regex(/^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!\.github(?:\/|$))[A-Za-z0-9][\w./-]{0,119}$/);

export const StudioShipInputSchema = z.discriminatedUnion("target", [
  z.strictObject({
    target: z.literal("share"),
    projectId: z.uuid(),
    versionId: z.uuid(),
    expiresInDays: z
      .number()
      .int()
      .min(1)
      .max(STUDIO_RETENTION.publication.maxDays)
      .default(STUDIO_RETENTION.publication.defaultDays),
  }),
  z.strictObject({
    target: z.literal("pull_request"),
    projectId: z.uuid(),
    versionId: z.uuid(),
    repo: RepoNameSchema,
    base: GitRefSchema.optional(),
    directory: RepoDirectorySchema.default("site"),
  }),
]);
export type StudioShipInput = z.infer<typeof StudioShipInputSchema>;

export const PUBLICATION_STATUSES = ["live", "suspended", "revoked", "expired"] as const;
export const PublicationStatusSchema = z.enum(PUBLICATION_STATUSES);
export type PublicationStatus = z.infer<typeof PublicationStatusSchema>;

export const PUBLICATION_SLUG_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const PublicationSlugSchema = z.string().regex(PUBLICATION_SLUG_PATTERN);

export const PublicationSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  versionId: z.uuid(),
  slug: PublicationSlugSchema,
  status: PublicationStatusSchema,
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  runId: z.uuid(),
  publishedByGithubLogin: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
  reports: z.number().int().nonnegative(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  suspendedReason: z.string().max(200).nullable(),
});
export type Publication = z.infer<typeof PublicationSchema>;

export type HostedRender = "serve" | "serve_rechecked" | "withhold";

export function decideHostedRender(input: {
  approved: { outputHash: string; kitVersion: string };
  rendered: { outputHash: string; kitVersion: string };
  recheck: () => { gate: "pass" | "fail"; allowed: boolean };
}): HostedRender {
  if (input.rendered.outputHash === input.approved.outputHash) return "serve";
  if (input.rendered.kitVersion === input.approved.kitVersion) return "withhold";
  const verdict = input.recheck();
  return verdict.gate === "pass" && verdict.allowed ? "serve_rechecked" : "withhold";
}

export function sharePath(slug: string): string {
  return `/s/${slug}`;
}

export const REPORT_REASONS = [
  "phishing",
  "scam",
  "malware",
  "impersonation",
  "illegal",
  "other",
] as const;
export const ReportReasonSchema = z.enum(REPORT_REASONS);
export type ReportReason = z.infer<typeof ReportReasonSchema>;

export const ReportRequestSchema = z.strictObject({
  reason: ReportReasonSchema,
  note: z.string().trim().max(500).optional(),
});
export type ReportRequest = z.infer<typeof ReportRequestSchema>;

export const PinnedFileSchema = FileEntrySchema.pick({ path: true, sha256: true, bytes: true });
export type PinnedFile = z.infer<typeof PinnedFileSchema>;

export const SHIP_STATUSES = [
  "published",
  "pull_request_opened",
  "rejected",
  "blocked",
  "not_authorised",
] as const;

export const StudioShipResultSchema = z.strictObject({
  target: ShipTargetSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  status: z.enum(SHIP_STATUSES),
  reason: z.string().max(400).optional(),
  files: z.array(PinnedFileSchema).max(64),
  publication: z
    .strictObject({
      publicationId: z.uuid(),
      slug: PublicationSlugSchema,
      path: z.string().regex(/^\/s\/[A-Za-z0-9_-]{22}$/),
      expiresAt: z.iso.datetime({ offset: true }),
    })
    .optional(),
  pullRequest: z
    .strictObject({
      url: z.url(),
      number: z.number().int().positive(),
      repo: RepoNameSchema,
      branch: z.string().min(1).max(250),
      base: z.string().min(1).max(250),
      commitSha: z.string().regex(/^[0-9a-f]{40}$/),
    })
    .optional(),
});
export type StudioShipResult = z.infer<typeof StudioShipResultSchema>;

export const STACKBLITZ_RUN_URL = "https://stackblitz.com/run";
export const STACKBLITZ_TEMPLATE = "html";
