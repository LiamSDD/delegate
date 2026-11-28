import { z } from "zod";

export const STUDIO_TIERS = ["kit", "code"] as const;
export const StudioTierSchema = z.enum(STUDIO_TIERS);
export type StudioTier = z.infer<typeof StudioTierSchema>;

export const STUDIO_CODE_TEMPLATE_IDS = [
  "vite-react",
  "next-app",
  "node-api",
  "node-cli",
  "browser-extension",
] as const;
export const StudioCodeTemplateIdSchema = z.enum(STUDIO_CODE_TEMPLATE_IDS);

export const STUDIO_PROMPT_MAX_CHARS = 2_000;
export const STUDIO_CHANGE_MAX_CHARS = 1_000;

const timestamp = z.iso.datetime({ offset: true });

export const StudioProjectIdParamsSchema = z.strictObject({
  projectId: z.uuid().describe("The Studio project's id."),
});

export const EmbedIdParamsSchema = z.strictObject({
  embedId: z.uuid().describe("The embed's id."),
});

export const CreateStudioProjectRequestSchema = z
  .strictObject({
    prompt: z
      .string()
      .trim()
      .min(3)
      .max(STUDIO_PROMPT_MAX_CHARS)
      .describe("What to build, in plain language."),
    tier: StudioTierSchema.default("kit").describe(
      "`kit` builds static pages from the checked kit; `code` writes a real project in a sandbox.",
    ),
    templateId: StudioCodeTemplateIdSchema.optional().describe(
      "The code-tier template; `vite-react` when omitted.",
    ),
  })
  .refine((body) => body.templateId === undefined || body.tier === "code", {
    error: "A template is chosen for the code tier only.",
    path: ["templateId"],
  })
  .describe("A Studio build to start.");
export type CreateStudioProjectRequest = z.input<typeof CreateStudioProjectRequestSchema>;

export const StudioStartedSchema = z
  .object({
    projectId: z.uuid(),
    runId: z.uuid().describe("The run that builds the change; follow it with the Runs operations."),
    tier: StudioTierSchema,
    studioUrl: z.string().describe("The project in the web app."),
    runUrl: z.string().describe("The run in the web app."),
  })
  .describe("A Studio build or change that started.");
export type StudioStarted = z.infer<typeof StudioStartedSchema>;

export const ChangeStudioProjectRequestSchema = z
  .strictObject({
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(STUDIO_CHANGE_MAX_CHARS)
      .describe("The change, in plain language."),
    parentVersionId: z
      .uuid()
      .optional()
      .describe("The version the change starts from; the head version when omitted."),
  })
  .describe("A change to a Studio project.");
export type ChangeStudioProjectRequest = z.input<typeof ChangeStudioProjectRequestSchema>;

export const StudioVersionSchema = z
  .object({
    id: z.uuid(),
    number: z.number().int().nonnegative(),
    parentVersionId: z.uuid().nullable(),
    label: z.string().nullable(),
    status: z.string().describe("The version's check status, as the web app shows it."),
    runId: z.uuid(),
    createdAt: timestamp,
  })
  .describe("One immutable version of a Studio project.");
export type StudioVersion = z.infer<typeof StudioVersionSchema>;

export const StudioVersionListSchema = z
  .object({ data: z.array(StudioVersionSchema) })
  .describe("A project's versions, newest first.");

export const StudioProjectSchema = z
  .object({
    id: z.uuid(),
    tier: StudioTierSchema,
    name: z.string(),
    templateId: z.string().nullable().describe("The code-tier template; null for kit projects."),
    archetype: z.string().nullable().describe("The kind of kit project; null for code projects."),
    headVersionId: z.uuid().nullable(),
    activeRunId: z.uuid().nullable().describe("The build running now, if any."),
    head: StudioVersionSchema.nullable(),
    createdAt: timestamp,
    expiresAt: timestamp.nullable(),
    studioUrl: z.string(),
  })
  .describe("A Studio project with its head version.");
export type StudioProject = z.infer<typeof StudioProjectSchema>;

export const ListStudioFilesQuerySchema = z.strictObject({
  versionId: z.uuid().optional().describe("The version to read; the head version when omitted."),
});
export type ListStudioFilesQuery = z.input<typeof ListStudioFilesQuerySchema>;

export const StudioFileSchema = z.object({
  path: z.string(),
  mediaType: z.string().nullable(),
  sha256: z.string(),
  bytes: z.number().int().nonnegative(),
  encoding: z.enum(["utf8", "base64"]),
  content: z.string(),
});
export type StudioFile = z.infer<typeof StudioFileSchema>;

export const StudioFilesSchema = z
  .object({
    projectId: z.uuid(),
    versionId: z.uuid(),
    tier: StudioTierSchema,
    outputHash: z
      .string()
      .nullable()
      .describe("For kit projects, the hash of the rendered output the checks ran on."),
    files: z.array(StudioFileSchema),
  })
  .describe(
    "The exact files of one version: the rendered site for kit projects, the source for code projects.",
  );
export type StudioFiles = z.infer<typeof StudioFilesSchema>;

export const EMBED_KINDS = ["static", "deployment"] as const;
export const EMBED_STATUSES = ["pending", "active", "revoked", "blocked"] as const;
export const EMBED_ACTIVATION_STATES = [
  "scanning",
  "awaiting_approval",
  "activating",
  "active",
  "blocked",
  "declined",
  "failed",
] as const;
export const EMBED_MAX_ORIGINS = 10;

export const EmbedOriginsSchema = z
  .array(z.string().max(300))
  .min(1)
  .max(EMBED_MAX_ORIGINS)
  .describe(
    "The sites allowed to frame the embed: https origins only, without a path or wildcard, at most 10. Upper case and a trailing slash are normalised.",
  );

export const CreateEmbedRequestSchema = z
  .strictObject({
    kind: z
      .enum(EMBED_KINDS)
      .optional()
      .describe("`deployment` when deploymentUrl is given, otherwise `static`."),
    versionId: z
      .uuid()
      .optional()
      .describe("For a static embed, the version to pin; the head version when omitted."),
    deploymentUrl: z
      .string()
      .max(2048)
      .optional()
      .describe("For a server build, the https address of your own deployment."),
    origins: EmbedOriginsSchema,
    confirm: z
      .boolean()
      .optional()
      .describe(
        "Must be true for a deployment embed: it confirms the deployment is yours and that Delegate does not check what it serves.",
      ),
  })
  .superRefine((body, ctx) => {
    const kind = body.kind ?? (body.deploymentUrl === undefined ? "static" : "deployment");
    if (kind === "deployment" && body.deploymentUrl === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["deploymentUrl"],
        message: "A deployment embed needs its https address.",
      });
    if (kind === "static" && body.deploymentUrl !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["deploymentUrl"],
        message: "A static embed has no deployment address.",
      });
    if (kind === "deployment" && body.versionId !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["versionId"],
        message: "A deployment embed pins no version.",
      });
  })
  .describe(
    "An embed to create. A static embed is scanned and waits for the owner's approval in the web app before it serves anything.",
  );
export type CreateEmbedRequest = z.input<typeof CreateEmbedRequestSchema>;

export const UpdateEmbedOriginsRequestSchema = z
  .strictObject({ origins: EmbedOriginsSchema })
  .describe("The new list of allowed sites, replacing the old one.");
export type UpdateEmbedOriginsRequest = z.input<typeof UpdateEmbedOriginsRequestSchema>;

export const ActivateEmbedRequestSchema = z
  .strictObject({
    versionId: z
      .uuid()
      .optional()
      .describe("The version to show instead; the project's head version when omitted."),
  })
  .describe("The version a static embed should show next.");
export type ActivateEmbedRequest = z.input<typeof ActivateEmbedRequestSchema>;

export const EmbedActivationSchema = z
  .object({
    runId: z.uuid(),
    versionId: z.uuid(),
    state: z.enum(EMBED_ACTIVATION_STATES),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    approval: z
      .object({
        origins: z.array(z.string()),
        outputHash: z.string(),
        files: z.number().int().nonnegative(),
        bytes: z.number().int().nonnegative(),
        paths: z.array(z.string()),
      })
      .nullable()
      .describe("What the owner is asked to approve, once the scan passed."),
  })
  .describe("The latest scan and approval of a static embed.");

export const EmbedResourceSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    kind: z.enum(EMBED_KINDS),
    versionId: z.uuid().nullable(),
    deploymentUrl: z.string().nullable(),
    origins: z.array(z.string()),
    status: z
      .enum(EMBED_STATUSES)
      .describe("Only an `active` embed shows anything; a static embed starts `pending`."),
    outputHash: z.string().nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
    snippet: z.string().describe("The one script tag to paste into an allowed site."),
    url: z.string().nullable().describe("What the frame loads, once the embed is active."),
    activation: EmbedActivationSchema.nullable(),
    studioUrl: z.string().describe("The project in the web app, where the owner approves."),
    runId: z.uuid().optional().describe("On create or update: the run that scans the files."),
  })
  .describe("An embed: one pinned build, framed only on the sites it lists.");
export type EmbedResource = z.infer<typeof EmbedResourceSchema>;

export const EmbedListSchema = z
  .object({ data: z.array(EmbedResourceSchema) })
  .describe("A project's embeds.");
