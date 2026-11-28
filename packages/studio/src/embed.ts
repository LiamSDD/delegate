import { z } from "zod";

import { Sha256Schema } from "./ids";
import { PublicScanFindingSchema, PublicScanVerdictSchema } from "./public";

export const STUDIO_EMBED_MISSION_ID = "studio-embed" as const;
export const STUDIO_EMBED_POLICY_ID = "studio-embed-approval" as const;
export const STUDIO_EMBED_ACTIVATE_TOOL = "studio.activate_embed" as const;

export const EMBED_LIMITS = {
  maxOrigins: 10,
  maxPerProject: 5,
  maxPerWorkspace: 25,
  cdnSeconds: 60,
  minHeight: 120,
  maxHeight: 4000,
  maxFiles: 64,
  maxBytes: 2_097_152,
} as const;

export const EMBED_KINDS = ["static", "deployment"] as const;
export const EmbedKindSchema = z.enum(EMBED_KINDS);
export type EmbedKind = z.infer<typeof EmbedKindSchema>;

export const EMBED_STATUSES = ["pending", "active", "revoked", "blocked"] as const;
export const EmbedStatusSchema = z.enum(EMBED_STATUSES);
export type EmbedStatus = z.infer<typeof EmbedStatusSchema>;

export const EMBED_COPY = {
  notAllowed: "This embed is not allowed on this site",
  originUnset: "Embeds need a public address that is not set up yet",
  revoked: "This embed was removed by its owner",
  unavailable: "This embed is not available",
  frameTitle: "Embedded app made with Delegate",
  staticOnly:
    "Only static builds (kit pages and Vite apps) can be served as embeds. Embed a server build from your own deployment's address.",
  busy: "Busy right now, try again in a minute",
  consent:
    "Activating puts these exact files on the public address, inside frames on the sites you listed, until you remove the embed. Your approval is your consent, not a safety review.",
  scanBlocked:
    "This build cannot be embedded because the safety scan found something public pages may not contain. The findings are listed; the private preview and the download still work.",
} as const;

const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const PLAIN_ORIGIN = new RegExp(`^https://${HOST_LABEL}(?:\\.${HOST_LABEL})*(?::(\\d{1,5}))?$`);

function originProblem(value: string): string | null {
  if (value.includes("*")) return "Wildcards are not allowed in an origin";
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(value)?.[1];
  if (scheme !== "https") return "An origin must use https";
  const rest = value.slice("https://".length);
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  if (authority.includes("@")) return "An origin cannot carry a user name or password";
  if (rest.length > authority.length) return "An origin has no path, query or fragment";
  const match = PLAIN_ORIGIN.exec(value);
  if (match === null) return "Not an origin: use https://host or https://host:port";
  const port = match[1];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65_535))
    return "Not an origin: the port is out of range";
  return null;
}

export function normaliseEmbedOrigin(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.endsWith("/") && !trimmed.endsWith("//") ? trimmed.slice(0, -1) : trimmed;
}

export const EmbedOriginSchema = z
  .string()
  .max(300)
  .transform((raw, ctx) => {
    const value = normaliseEmbedOrigin(raw);
    const problem = value === "" ? "Not an origin: it is empty" : originProblem(value);
    if (problem !== null) {
      ctx.addIssue({ code: "custom", message: problem });
      return z.NEVER;
    }
    return value;
  });

export const EmbedOriginListSchema = z
  .array(EmbedOriginSchema)
  .min(1)
  .max(EMBED_LIMITS.maxOrigins)
  .superRefine((origins, ctx) => {
    origins.forEach((origin, index) => {
      if (origins.indexOf(origin) !== index)
        ctx.addIssue({ code: "custom", path: [index], message: "Each origin is listed once" });
    });
  });

export const EmbedDeploymentUrlSchema = z.url({ protocol: /^https$/ }).max(2048);

const timestamp = z.iso.datetime({ offset: true });

export const EmbedSchema = z
  .strictObject({
    id: z.uuid(),
    projectId: z.uuid(),
    workspaceId: z.uuid(),
    kind: EmbedKindSchema,
    versionId: z.uuid().nullable(),
    deploymentUrl: EmbedDeploymentUrlSchema.nullable(),
    origins: EmbedOriginListSchema,
    status: EmbedStatusSchema,
    outputHash: Sha256Schema.nullable(),
    createdBy: z.string().min(1).max(200),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .superRefine((embed, ctx) => {
    if (embed.kind === "static") {
      if (embed.versionId === null)
        ctx.addIssue({
          code: "custom",
          path: ["versionId"],
          message: "A static embed pins a version",
        });
      if (embed.deploymentUrl !== null)
        ctx.addIssue({
          code: "custom",
          path: ["deploymentUrl"],
          message: "A static embed has no deployment address",
        });
      if (embed.status === "active" && embed.outputHash === null)
        ctx.addIssue({
          code: "custom",
          path: ["outputHash"],
          message: "An active static embed records the hash of the bytes it serves",
        });
      return;
    }
    if (embed.deploymentUrl === null)
      ctx.addIssue({
        code: "custom",
        path: ["deploymentUrl"],
        message: "A deployment embed needs its https address",
      });
    if (embed.versionId !== null)
      ctx.addIssue({
        code: "custom",
        path: ["versionId"],
        message: "A deployment embed pins no version",
      });
    if (embed.outputHash !== null)
      ctx.addIssue({
        code: "custom",
        path: ["outputHash"],
        message: "Delegate serves no bytes for a deployment embed",
      });
  });
export type Embed = z.infer<typeof EmbedSchema>;

export const CreateEmbedRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("static"),
    versionId: z.uuid(),
    origins: EmbedOriginListSchema,
  }),
  z.strictObject({
    kind: z.literal("deployment"),
    deploymentUrl: EmbedDeploymentUrlSchema,
    origins: EmbedOriginListSchema,
    confirm: z.literal(true, {
      error:
        "Confirm that this is your own deployment and that Delegate does not check what it serves",
    }),
  }),
]);
export type CreateEmbedRequest = z.infer<typeof CreateEmbedRequestSchema>;

export const UpdateEmbedOriginsRequestSchema = z.strictObject({
  origins: EmbedOriginListSchema,
});
export type UpdateEmbedOriginsRequest = z.infer<typeof UpdateEmbedOriginsRequestSchema>;

export const ActivateEmbedRequestSchema = z.strictObject({
  versionId: z.uuid(),
});
export type ActivateEmbedRequest = z.infer<typeof ActivateEmbedRequestSchema>;

export const EMBED_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
export const EmbedPathIdSchema = z.string().regex(EMBED_ID_PATTERN);

export function embedBasePath(embedId: string): string {
  if (!EMBED_ID_PATTERN.test(embedId)) throw new Error("Not an embed id");
  return `/e/${embedId}/`;
}

export const EmbedMetaSchema = z.strictObject({
  kind: EmbedKindSchema,
  src: EmbedDeploymentUrlSchema,
  origins: EmbedOriginListSchema,
});
export type EmbedMeta = z.infer<typeof EmbedMetaSchema>;

export const EMBED_MESSAGE_TYPES = ["delegate-embed:ready", "delegate-embed:resize"] as const;

export const EmbedFrameMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("delegate-embed:ready"), embedId: EmbedPathIdSchema }),
  z.strictObject({
    type: z.literal("delegate-embed:resize"),
    embedId: EmbedPathIdSchema,
    height: z.number().int().min(EMBED_LIMITS.minHeight).max(EMBED_LIMITS.maxHeight),
  }),
]);
export type EmbedFrameMessage = z.infer<typeof EmbedFrameMessageSchema>;

export function clampEmbedHeight(height: number): number {
  if (!Number.isFinite(height)) return EMBED_LIMITS.minHeight;
  return Math.min(EMBED_LIMITS.maxHeight, Math.max(EMBED_LIMITS.minHeight, Math.round(height)));
}

export const EmbedScanResultSchema = z.strictObject({
  scannerVersion: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  outputHash: Sha256Schema,
  verdict: PublicScanVerdictSchema,
  findings: z.array(PublicScanFindingSchema).max(60),
});
export type EmbedScanResult = z.infer<typeof EmbedScanResultSchema>;

export const StudioEmbedInputSchema = z.strictObject({
  embedId: z.uuid(),
  versionId: z.uuid().optional(),
});
export type StudioEmbedInput = z.infer<typeof StudioEmbedInputSchema>;

export const STUDIO_EMBED_STEP_IDS = {
  collect: "collect",
  scan: "scan",
  approve: "approve",
  activate: "activate",
} as const;

export const ResolvedEmbedSchema = z.strictObject({
  embedId: z.uuid(),
  projectId: z.uuid(),
  kind: EmbedKindSchema,
  origins: EmbedOriginListSchema,
  outputHash: Sha256Schema.nullable(),
  deploymentUrl: EmbedDeploymentUrlSchema.nullable(),
});
export type ResolvedEmbed = z.infer<typeof ResolvedEmbedSchema>;

export function embedApprovalId(outputHash: string): string {
  return `emb_${outputHash.slice(0, 24)}`;
}

export const EmbedApprovalActionSchema = z.strictObject({
  kind: z.literal(STUDIO_EMBED_MISSION_ID),
  approvalId: z.string().regex(/^emb_[0-9a-f]{24}$/),
  embedId: z.uuid(),
  projectId: z.uuid(),
  versionId: z.uuid(),
  outputHash: Sha256Schema,
  origins: EmbedOriginListSchema,
  files: z.number().int().positive().max(EMBED_LIMITS.maxFiles),
  bytes: z.number().int().positive().max(EMBED_LIMITS.maxBytes),
});
export type EmbedApprovalAction = z.infer<typeof EmbedApprovalActionSchema>;

export const StudioEmbedResultSchema = z.strictObject({
  embedId: z.uuid(),
  status: EmbedStatusSchema,
  versionId: z.uuid().nullable(),
  outputHash: Sha256Schema.nullable(),
  scan: EmbedScanResultSchema.nullable(),
});
export type StudioEmbedResult = z.infer<typeof StudioEmbedResultSchema>;
