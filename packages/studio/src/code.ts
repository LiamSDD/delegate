import { z } from "zod";

import { EnvManifestSchema, SmokePlanSchema, StackFeatureSchema } from "./fullstack";
import { StudioGuidanceSchema } from "./guidance";
import { Sha256Schema } from "./ids";

export const CODE_TIER_LABEL = "Experimental" as const;

export function studioCodePlaybookKey(templateId: CodeTemplateId): string {
  return `studio-code:${templateId}`;
}

export const CODE_TEMPLATE_IDS = [
  "vite-react",
  "next-app",
  "next-fullstack",
  "node-api",
  "node-cli",
  "browser-extension",
] as const;
export const CodeTemplateIdSchema = z.enum(CODE_TEMPLATE_IDS);
export type CodeTemplateId = z.infer<typeof CodeTemplateIdSchema>;

export const CODE_FRAMEWORKS = ["vite-react", "next", "node", "extension"] as const;
export const CodeFrameworkSchema = z.enum(CODE_FRAMEWORKS);

export const TemplateVersionSchema = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);

export const CODE_DEPENDENCY_ALLOWLIST = [
  "react",
  "react-dom",
  "vite",
  "@vitejs/plugin-react",
  "typescript",
  "vitest",
  "@types/react",
  "@types/react-dom",
  "@types/node",
  "next",
  "zod",
  "drizzle-orm",
  "drizzle-kit",
  "@electric-sql/pglite",
  "@neondatabase/serverless",
  "next-auth",
  "@auth/drizzle-adapter",
  "better-auth",
  "stripe",
  "hono",
  "@hono/node-server",
  "commander",
  "@types/chrome",
  "@crxjs/vite-plugin",
] as const;

export const PackageNameSchema = z
  .string()
  .max(214)
  .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/);
export const ExactVersionSchema = z
  .string()
  .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9a-z.]{1,40})?$/);

const DependencyMapSchema = z
  .record(PackageNameSchema, ExactVersionSchema)
  .refine((deps) => Object.keys(deps).length <= 40, { error: "At most 40 dependencies" })
  .refine(
    (deps) =>
      Object.keys(deps).every((name) =>
        (CODE_DEPENDENCY_ALLOWLIST as readonly string[]).includes(name),
      ),
    { error: "Every dependency must be on the code tier allow-list" },
  );

export const SANDBOX_INSTALL_COMMAND = {
  cmd: "npm",
  args: ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
} as const;

const CommandArgSchema = z.string().regex(/^[A-Za-z0-9@._:/=+,-]{1,120}$/);

export const TemplateCommandSchema = z.strictObject({
  cmd: z.enum(["npm", "npx", "node"]),
  args: z.array(CommandArgSchema).max(16),
  timeoutMs: z.number().int().min(1_000).max(600_000),
});
export type TemplateCommand = z.infer<typeof TemplateCommandSchema>;

const DirectorySchema = z.string().regex(/^(?:[a-z0-9][a-z0-9_-]{0,40}\/){1,3}$/);

export const CODE_FILE_EXTENSIONS = [".ts", ".tsx", ".css", ".json", ".md", ".sql"] as const;

export const CODE_PROTECTED_FILES = [
  "package.json",
  "package-lock.json",
  ".npmrc",
  "tsconfig.json",
  "vite.config.ts",
  "next.config.ts",
  "drizzle.config.ts",
  "vitest.config.ts",
  "manifest.json",
] as const;

export const CodeFilePathSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/[\]-]*$/)
  .refine((path) => !path.split("/").some((part) => part === "" || part.startsWith(".")), {
    error: "No empty, dot or dot-dot path segments",
  })
  .refine((path) => !path.split("/").includes("node_modules"), {
    error: "No path under node_modules",
  })
  .refine((path) => CODE_FILE_EXTENSIONS.some((extension) => path.endsWith(extension)), {
    error: `A code file ends with one of ${CODE_FILE_EXTENSIONS.join(", ")}`,
  });

export const TemplateOutputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("static"), dir: DirectorySchema }),
  z.strictObject({
    kind: z.literal("server"),
    port: z.number().int().min(1_024).max(65_535),
    start: TemplateCommandSchema,
  }),
  z.strictObject({ kind: z.literal("package"), dir: DirectorySchema }),
  z.strictObject({ kind: z.literal("extension"), dir: DirectorySchema }),
]);
export type TemplateOutput = z.infer<typeof TemplateOutputSchema>;
export type TemplateOutputKind = TemplateOutput["kind"];

const OUTPUT_KINDS_BY_FRAMEWORK: Record<
  z.infer<typeof CodeFrameworkSchema>,
  readonly TemplateOutputKind[]
> = {
  "vite-react": ["static"],
  next: ["server"],
  node: ["server", "package"],
  extension: ["extension"],
};

export const CodeTemplateManifestSchema = z
  .strictObject({
    id: CodeTemplateIdSchema,
    version: TemplateVersionSchema,
    framework: CodeFrameworkSchema,
    stack: z.array(StackFeatureSchema).max(4),
    dependencies: DependencyMapSchema,
    devDependencies: DependencyMapSchema,
    lockfileSha256: Sha256Schema,
    writableRoots: z.array(DirectorySchema).min(1).max(8),
    commands: z.strictObject({
      typecheck: TemplateCommandSchema,
      build: TemplateCommandSchema,
      test: TemplateCommandSchema,
    }),
    output: TemplateOutputSchema,
    env: EnvManifestSchema,
    smoke: SmokePlanSchema.nullable(),
  })
  .refine(
    (manifest) => OUTPUT_KINDS_BY_FRAMEWORK[manifest.framework].includes(manifest.output.kind),
    {
      error:
        "A Vite template builds static files, a Next.js template is previewed as a server, a Node template is a server or a package, and an extension template builds an unpacked extension",
    },
  )
  .refine((manifest) => manifest.stack.length === 0 || manifest.framework === "next", {
    error: "Sign-in, databases, API routes and payments need the Next.js template",
  });
export type CodeTemplateManifest = z.infer<typeof CodeTemplateManifestSchema>;

export const EXTENSION_PERMISSIONS = ["storage", "activeTab", "scripting"] as const;

const ExtensionPathSchema = z
  .string()
  .max(120)
  .regex(/^(?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:html|js|png|svg)$/, {
    error: "A file inside the extension: a relative path without .. or a leading slash",
  });
const ExtensionIconsSchema = z.record(z.string().regex(/^\d{1,3}$/), ExtensionPathSchema);

export const ExtensionManifestSchema = z.strictObject({
  manifest_version: z.literal(3),
  name: z.string().trim().min(1).max(75),
  short_name: z.string().trim().min(1).max(12).optional(),
  version: z.string().regex(/^\d{1,5}(?:\.\d{1,5}){0,3}$/),
  description: z.string().max(132).optional(),
  minimum_chrome_version: z
    .string()
    .regex(/^\d{1,4}(?:\.\d{1,5}){0,3}$/)
    .optional(),
  action: z
    .strictObject({
      default_title: z.string().max(75).optional(),
      default_popup: ExtensionPathSchema.optional(),
      default_icon: z.union([ExtensionPathSchema, ExtensionIconsSchema]).optional(),
    })
    .optional(),
  background: z
    .strictObject({
      service_worker: ExtensionPathSchema,
      type: z.literal("module").optional(),
    })
    .optional(),
  icons: ExtensionIconsSchema.optional(),
  options_page: ExtensionPathSchema.optional(),
  permissions: z.array(z.enum(EXTENSION_PERMISSIONS)).max(EXTENSION_PERMISSIONS.length).optional(),
});
export type ExtensionManifest = z.infer<typeof ExtensionManifestSchema>;

export function isWritableCodePath(
  manifest: Pick<CodeTemplateManifest, "writableRoots">,
  path: string,
): boolean {
  if (!CodeFilePathSchema.safeParse(path).success) return false;
  if ((CODE_PROTECTED_FILES as readonly string[]).includes(path)) return false;
  return manifest.writableRoots.some((root) => path.startsWith(root));
}

export const CODE_LIMITS = {
  briefChars: 2_000,
  changeRequestChars: 1_000,
  files: 40,
  guestFiles: 16,
  fileBytes: 24_576,
  sourceBytes: 262_144,
  guestSourceBytes: 98_304,
  unitOutputTokens: 4_000,
  fixRounds: 3,
  diagnosticsPerRound: 20,
  outputTailChars: 8_000,
  staticBuildBytes: 2_097_152,
  staticBuildFiles: 64,
  versionsPerProject: 20,
  projects: 3,
  guestProjects: 1,
} as const;

export const CODE_BUDGETS = {
  create: { modelCalls: 60, tokens: 400_000 },
  change: { modelCalls: 24, tokens: 160_000 },
} as const;

export const CODE_LIMITS_BYOK = {
  ...CODE_LIMITS,
  files: 80,
  fileBytes: 49_152,
  sourceBytes: 1_048_576,
} as const;

export const CODE_BUDGETS_BYOK = {
  create: { modelCalls: 120, tokens: 1_500_000 },
  change: { modelCalls: 48, tokens: 600_000 },
} as const;

export interface CodeBudget {
  modelCalls: number;
  tokens: number;
}

export interface CodeLimits {
  files: number;
  guestFiles: number;
  fileBytes: number;
  sourceBytes: number;
  guestSourceBytes: number;
}

export type CodeAudience = "public-demo" | "owner" | "byok";

export function codeBudgetsFor(audience: CodeAudience): {
  budgets: { create: CodeBudget; change: CodeBudget };
  limits: typeof CODE_LIMITS | typeof CODE_LIMITS_BYOK;
} {
  return audience === "byok"
    ? { budgets: CODE_BUDGETS_BYOK, limits: CODE_LIMITS_BYOK }
    : { budgets: CODE_BUDGETS, limits: CODE_LIMITS };
}

export function CodeFileSchemaFor(limits: Pick<CodeLimits, "fileBytes">) {
  return z.strictObject({
    path: CodeFilePathSchema,
    content: z.string().max(limits.fileBytes),
    sha256: Sha256Schema,
    bytes: z.number().int().nonnegative().max(limits.fileBytes),
  });
}

export const CodeFileSchema = CodeFileSchemaFor(CODE_LIMITS);
export type CodeFile = z.infer<typeof CodeFileSchema>;

export const CODE_FILE_SOURCES = ["template", "model", "default", "user"] as const;
export const CodeFileSourceSchema = z.enum(CODE_FILE_SOURCES);
export type CodeFileSource = z.infer<typeof CodeFileSourceSchema>;

export const CODE_STEP_IDS = ["plan", "write", "verify", "fix", "finalise"] as const;
export const CodeStepIdSchema = z.enum(CODE_STEP_IDS);
export type CodeStepId = z.infer<typeof CodeStepIdSchema>;

export const CodeUnitResultSchema = z.strictObject({
  unitId: Sha256Schema,
  step: CodeStepIdSchema,
  path: CodeFilePathSchema,
  action: z.enum(["write", "delete"]),
  content: z.string().max(CODE_LIMITS_BYOK.fileBytes).nullable(),
  sha256: Sha256Schema.nullable(),
  source: CodeFileSourceSchema,
  attempts: z.number().int().nonnegative().max(8),
  modelsTried: z.number().int().nonnegative().max(4),
  failures: z.array(z.string().min(1).max(200)).max(8),
});
export type CodeUnitResult = z.infer<typeof CodeUnitResultSchema>;

export const CodePlanSchema = z.strictObject({
  templateId: CodeTemplateIdSchema,
  stack: z.array(StackFeatureSchema).max(4),
  files: z
    .array(
      z.strictObject({
        path: CodeFilePathSchema,
        purpose: z.string().trim().min(3).max(200),
      }),
    )
    .min(1)
    .max(CODE_LIMITS_BYOK.files),
  unsupported: z.array(z.string().trim().min(3).max(200)).max(12),
});
export type CodePlan = z.infer<typeof CodePlanSchema>;

export const SANDBOX_JOB_STEPS = [
  "install",
  "typecheck",
  "build",
  "test",
  "serve",
  "smoke",
] as const;
export const SandboxJobStepSchema = z.enum(SANDBOX_JOB_STEPS);
export type SandboxJobStep = z.infer<typeof SandboxJobStepSchema>;

export const DiagnosticSchema = z.strictObject({
  source: z.enum(["typescript", "build", "test", "smoke"]),
  path: CodeFilePathSchema.nullable(),
  line: z.number().int().positive().nullable(),
  column: z.number().int().positive().nullable(),
  code: z.string().max(40).nullable(),
  message: z.string().min(1).max(500),
});
export type Diagnostic = z.infer<typeof DiagnosticSchema>;

export const SandboxStepReportSchema = z.strictObject({
  step: SandboxJobStepSchema,
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  timedOut: z.boolean(),
  outputTail: z.string().max(CODE_LIMITS.outputTailChars),
  diagnostics: z.array(DiagnosticSchema).max(CODE_LIMITS.diagnosticsPerRound),
});
export type SandboxStepReport = z.infer<typeof SandboxStepReportSchema>;

export const SANDBOX_JOB_STATUSES = ["passed", "failed", "refused", "unavailable"] as const;
export const SandboxJobStatusSchema = z.enum(SANDBOX_JOB_STATUSES);

export const CodePreviewSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("static"),
    buildHash: Sha256Schema,
    files: z.number().int().positive().max(CODE_LIMITS.staticBuildFiles),
    bytes: z.number().int().positive().max(CODE_LIMITS.staticBuildBytes),
  }),
  z.strictObject({
    kind: z.literal("server"),
    url: z.url({ protocol: /^https$/ }),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
]);
export type CodePreview = z.infer<typeof CodePreviewSchema>;

export const SandboxJobReportSchema = z.strictObject({
  jobId: z.string().min(1).max(120),
  sourceHash: Sha256Schema,
  templateId: CodeTemplateIdSchema,
  templateVersion: TemplateVersionSchema,
  round: z.number().int().nonnegative().max(CODE_LIMITS.fixRounds),
  status: SandboxJobStatusSchema,
  refusal: z.enum(["quota", "sandbox_unavailable", "flag_off", "plan"]).nullable(),
  steps: z.array(SandboxStepReportSchema).max(SANDBOX_JOB_STEPS.length),
  cpuMsCharged: z.number().int().nonnegative(),
  preview: CodePreviewSchema.nullable(),
});
export type SandboxJobReport = z.infer<typeof SandboxJobReportSchema>;

export const CODE_VERSION_STATUSES = ["scaffold", "verified", "partial", "failed"] as const;
export const CodeVersionStatusSchema = z.enum(CODE_VERSION_STATUSES);
export type CodeVersionStatus = z.infer<typeof CodeVersionStatusSchema>;

export const CodeFileEntrySchema = z.strictObject({
  path: CodeFilePathSchema,
  sha256: Sha256Schema,
  bytes: z.number().int().nonnegative().max(CODE_LIMITS_BYOK.fileBytes),
  source: CodeFileSourceSchema,
});
export type CodeFileEntry = z.infer<typeof CodeFileEntrySchema>;

export const CodeVersionSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  number: z.number().int().nonnegative(),
  parentVersionId: z.uuid().nullable(),
  templateId: CodeTemplateIdSchema,
  templateVersion: TemplateVersionSchema,
  sourceHash: Sha256Schema,
  files: z.array(CodeFileEntrySchema).min(1).max(CODE_LIMITS_BYOK.files),
  status: CodeVersionStatusSchema,
  buildHash: Sha256Schema.nullable(),
  runId: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type CodeVersion = z.infer<typeof CodeVersionSchema>;

export const CodeProjectSchema = z.strictObject({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string().min(1).max(80),
  templateId: CodeTemplateIdSchema,
  headVersionId: z.uuid().nullable(),
  activeRunId: z.uuid().nullable(),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type CodeProject = z.infer<typeof CodeProjectSchema>;

export const CodeProjectSummarySchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  templateId: CodeTemplateIdSchema,
  headVersionId: z.uuid().nullable(),
  activeRunId: z.uuid().nullable(),
  versions: z.number().int().nonnegative(),
  head: z
    .strictObject({
      number: z.number().int().nonnegative(),
      status: CodeVersionStatusSchema,
      stubs: z.number().int().nonnegative(),
      built: z.boolean(),
    })
    .nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
});
export type CodeProjectSummary = z.infer<typeof CodeProjectSummarySchema>;

export const CodeCreateInputSchema = z.strictObject({
  mode: z.literal("create"),
  projectId: z.uuid(),
  scaffoldVersionId: z.uuid(),
  brief: z.string().trim().min(3).max(CODE_LIMITS.briefChars),
  templateId: CodeTemplateIdSchema,
  guidance: StudioGuidanceSchema.optional(),
});
export const CodeChangeInputSchema = z.strictObject({
  mode: z.literal("change"),
  projectId: z.uuid(),
  parentVersionId: z.uuid(),
  request: z.string().trim().min(1).max(CODE_LIMITS.changeRequestChars),
  guidance: StudioGuidanceSchema.optional(),
});
export const StudioCodeInputSchema = z.discriminatedUnion("mode", [
  CodeCreateInputSchema,
  CodeChangeInputSchema,
]);
export type StudioCodeInput = z.infer<typeof StudioCodeInputSchema>;

export const StudioCodeShipInputSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  repo: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  base: z.string().min(1).max(250).optional(),
});
export type StudioCodeShipInput = z.infer<typeof StudioCodeShipInputSchema>;

export const CodeVersionArtifactSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
  number: z.number().int().nonnegative(),
  templateId: CodeTemplateIdSchema,
  sourceHash: Sha256Schema,
  status: CodeVersionStatusSchema,
  files: z.number().int().positive().max(CODE_LIMITS_BYOK.files),
  build: SandboxJobReportSchema.nullable(),
});
export type CodeVersionArtifact = z.infer<typeof CodeVersionArtifactSchema>;

export const SANDBOX_CPU = {
  hobbyMonthlyMs: 5 * 3_600_000,
  shipAPrReserveMs: 2 * 3_600_000,
  studioMonthlyMs: 3 * 3_600_000,
  connectedWorkspaceMonthlyMs: 20 * 60_000,
  ownerWorkspaceMonthlyMs: 3 * 3_600_000,
  guestDailyMs: 240_000,
  guestsDailyMs: 960_000,
  guestsStopAtStudioShare: 0.5,
  jobReserveMs: 240_000,
  jobWallClockMs: 120_000,
  vcpus: 2,
} as const;

export const SANDBOX_TIERS = ["owner", "connected", "guest"] as const;
export const SandboxTierSchema = z.enum(SANDBOX_TIERS);
export type SandboxTier = z.infer<typeof SandboxTierSchema>;

export const CODE_PREVIEW_KINDS: Record<SandboxTier, readonly ("static" | "server")[]> = {
  owner: ["static", "server"],
  connected: ["static", "server"],
  guest: ["static"],
};

export function cpuMsCharged(wallClockMs: number, vcpus: number = SANDBOX_CPU.vcpus): number {
  return Math.max(0, Math.ceil(wallClockMs)) * vcpus;
}

export const SandboxReservationRefusalSchema = z.enum([
  "workspace_month",
  "studio_month",
  "guest_day",
  "guests_day",
  "guests_paused",
  "tier",
]);
export type SandboxReservationRefusal = z.infer<typeof SandboxReservationRefusalSchema>;

export const SandboxReservationSchema = z.discriminatedUnion("granted", [
  z.strictObject({
    granted: z.literal(true),
    reservationId: z.string().min(1).max(120),
    reservedMs: z.number().int().positive(),
  }),
  z.strictObject({
    granted: z.literal(false),
    refusal: SandboxReservationRefusalSchema,
    resetsAt: z.iso.datetime({ offset: true }),
  }),
]);
export type SandboxReservation = z.infer<typeof SandboxReservationSchema>;

export const SandboxUsageSchema = z.strictObject({
  tier: SandboxTierSchema,
  usedMs: z.number().int().nonnegative(),
  limitMs: z.number().int().nonnegative(),
  studioUsedMs: z.number().int().nonnegative(),
  studioLimitMs: z.number().int().positive(),
  resetsAt: z.iso.datetime({ offset: true }),
});
export type SandboxUsage = z.infer<typeof SandboxUsageSchema>;

export const STUDIO_CODE_COPY = {
  label: "Experimental: code written by a model",
  tierNote:
    "The code tier writes a real project and checks it by installing, type-checking, building and testing it in an isolated sandbox. It is slower and less reliable than the kit, which stays the default.",
  fallbackToKit:
    "This could not be built as code within its limits. A site from Delegate's building blocks can still be built instantly.",
  failedBuild:
    "The project did not pass its checks in the sandbox, so this version is kept as failed and cannot be hosted. The errors are listed under Checks; ask for a fix.",
  quotaMonth:
    "Code builds are busy until the month resets. The kit still builds this instantly, and your project is saved.",
  quotaDay:
    "Code builds are busy for today. Try again tomorrow, or build with the kit now; your project is saved.",
  codeTierOff: "Code builds are switched off on this deployment. The kit builds this for you now.",
  busy: "Code builds are busy right now. The kit still builds this instantly; try code again later.",
  sandboxUnavailable:
    "The build sandbox is not available right now. Nothing was charged. Try again later or use the kit.",
  serverPreviewUnavailable:
    "This app needs a running server to preview, which is not available for it right now. Download it to run it yourself.",
  serverPreviewPublic:
    "This preview runs on a temporary sandbox address that anyone holding the link could open. It uses made-up data only and stops within 30 minutes.",
  partial:
    "The fix loop stopped with errors still open. They are listed with the file and line; the last version that built is kept.",
  stubbed:
    "No model wrote some of the planned files, so code left stubs in their place: an empty component, an empty module or a skipped test. The version is kept as partial and cannot be hosted until they are written; ask for those parts again.",
  stubbedFailed:
    "No model wrote some of the planned files, so code left stubs in their place: an empty component, an empty module or a skipped test.",
  notPublic:
    "Code projects are never hosted as public links by Delegate. Download them or open a pull request in your own GitHub account.",
} as const;

export function codeStubNote(paths: readonly string[], passed = true): string {
  const shown = paths.slice(0, 8).join(", ");
  const more = paths.length > 8 ? ` and ${String(paths.length - 8)} more` : "";
  return `${passed ? STUDIO_CODE_COPY.stubbed : STUDIO_CODE_COPY.stubbedFailed} Stubs: ${shown}${more}.`;
}
