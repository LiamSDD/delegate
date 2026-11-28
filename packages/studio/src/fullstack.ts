import { z } from "zod";

export const STACK_FEATURES = ["auth", "database", "api", "payments"] as const;
export const StackFeatureSchema = z.enum(STACK_FEATURES);
export type StackFeature = z.infer<typeof StackFeatureSchema>;

export const AUTH_LIBRARIES = ["authjs", "better-auth"] as const;
export const AuthLibrarySchema = z.enum(AUTH_LIBRARIES);
export type AuthLibrary = z.infer<typeof AuthLibrarySchema>;

export const STACK_DATABASES = {
  preview: "pglite",
  deploy: "postgres",
} as const;

export const ENV_VAR_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
export const EnvVarNameSchema = z.string().regex(ENV_VAR_NAME_PATTERN);

export const ENV_VAR_KINDS = ["secret", "url", "public"] as const;
export const EnvVarKindSchema = z.enum(ENV_VAR_KINDS);

export const EnvVarSpecSchema = z.strictObject({
  name: EnvVarNameSchema,
  kind: EnvVarKindSchema,
  purpose: z.string().trim().min(3).max(160),
  feature: StackFeatureSchema,
  whereToGet: z.url({ protocol: /^https$/ }).max(300),
  requiredForDeploy: z.boolean(),
});
export type EnvVarSpec = z.infer<typeof EnvVarSpecSchema>;

export const EnvManifestSchema = z
  .strictObject({ vars: z.array(EnvVarSpecSchema).max(24) })
  .refine(
    (manifest) => new Set(manifest.vars.map((spec) => spec.name)).size === manifest.vars.length,
    {
      error: "Each environment variable is declared once",
    },
  );
export type EnvManifest = z.infer<typeof EnvManifestSchema>;

export const PREVIEW_ENV_PREFIX = "delegate-preview-only-" as const;

export function previewEnvValue(name: string, seed: string): string {
  return `${PREVIEW_ENV_PREFIX}${name.toLowerCase()}-${seed}`;
}

const ENV_REFERENCE =
  /\bprocess\.env\.([A-Z][A-Z0-9_]{1,63})\b|\bprocess\.env\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\]/g;
const DYNAMIC_ENV_REFERENCE = /\bprocess\.env\[\s*(?!["'])/;

export const RUNTIME_ENV_NAMES: readonly string[] = ["NODE_ENV", "PORT", "VERCEL", "VERCEL_URL"];

export const SECRET_LITERAL_PATTERNS: readonly { id: string; pattern: RegExp }[] = [
  { id: "stripe-key", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/ },
  { id: "stripe-webhook-secret", pattern: /\bwhsec_[A-Za-z0-9]{8,}/ },
  { id: "database-url-with-password", pattern: /\bpostgres(?:ql)?:\/\/[^\s:/@]+:[^\s@]+@/ },
  { id: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { id: "private-key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: "jwt", pattern: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/ },
];

export interface SourceText {
  path: string;
  content: string;
}

export function envReferences(files: readonly SourceText[]): {
  names: string[];
  dynamic: string[];
} {
  const names = new Set<string>();
  const dynamic: string[] = [];
  for (const file of files) {
    for (const match of file.content.matchAll(ENV_REFERENCE)) {
      const name = match[1] ?? match[2];
      if (name !== undefined) names.add(name);
    }
    if (DYNAMIC_ENV_REFERENCE.test(file.content)) dynamic.push(file.path);
  }
  return { names: [...names].sort(), dynamic };
}

export const ENV_CHECK_ISSUES = [
  "undeclared",
  "unused",
  "dynamic-access",
  "secret-literal",
  "public-secret",
  "secret-in-client",
] as const;
export type EnvCheckIssueCode = (typeof ENV_CHECK_ISSUES)[number];

export interface EnvCheckIssue {
  code: EnvCheckIssueCode;
  name?: string;
  path?: string;
  detail: string;
}

const PUBLIC_PREFIXES = ["NEXT_PUBLIC_", "VITE_"];

const CLIENT_DIRECTIVE = /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/;

export function isClientModule(content: string): boolean {
  return CLIENT_DIRECTIVE.test(content);
}

export function checkEnvManifest(
  manifest: EnvManifest,
  files: readonly SourceText[],
): { ok: boolean; issues: EnvCheckIssue[] } {
  const issues: EnvCheckIssue[] = [];
  const { names, dynamic } = envReferences(files);
  const declared = new Set(manifest.vars.map((spec) => spec.name));
  for (const name of names)
    if (!declared.has(name) && !RUNTIME_ENV_NAMES.includes(name))
      issues.push({ code: "undeclared", name, detail: `${name} is read but not declared` });
  for (const spec of manifest.vars) {
    if (!names.includes(spec.name))
      issues.push({
        code: "unused",
        name: spec.name,
        detail: `${spec.name} is declared but never read`,
      });
    if (spec.kind === "secret" && PUBLIC_PREFIXES.some((prefix) => spec.name.startsWith(prefix)))
      issues.push({
        code: "public-secret",
        name: spec.name,
        detail: `${spec.name} is a secret with a prefix that ships it to the browser`,
      });
  }
  for (const path of dynamic)
    issues.push({
      code: "dynamic-access",
      path,
      detail: "process.env is read with a computed name",
    });
  for (const file of files)
    for (const { id, pattern } of SECRET_LITERAL_PATTERNS)
      if (pattern.test(file.content))
        issues.push({ code: "secret-literal", path: file.path, detail: `looks like a ${id}` });
  for (const file of files) {
    if (!isClientModule(file.content)) continue;
    for (const name of envReferences([file]).names)
      if (
        !PUBLIC_PREFIXES.some((prefix) => name.startsWith(prefix)) &&
        !RUNTIME_ENV_NAMES.includes(name)
      )
        issues.push({
          code: "secret-in-client",
          name,
          path: file.path,
          detail: `${name} is read in a browser component`,
        });
  }
  return { ok: issues.length === 0, issues };
}

export const VERCEL_DEPLOY_BASE = "https://vercel.com/new/clone" as const;

export const DeployButtonInputSchema = z.strictObject({
  repositoryUrl: z
    .url({ protocol: /^https$/ })
    .refine(
      (url) => /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(url),
      {
        error: "The repository is a github.com repository URL",
      },
    ),
  projectName: z.string().regex(/^[a-z0-9][a-z0-9-]{0,51}$/),
  envNames: z.array(EnvVarNameSchema).max(24),
  envDescription: z.string().trim().min(3).max(200),
  envLink: z.url({ protocol: /^https$/ }).max(300),
});
export type DeployButtonInput = z.infer<typeof DeployButtonInputSchema>;

export function vercelDeployUrl(input: DeployButtonInput): string {
  const parsed = DeployButtonInputSchema.parse(input);
  const url = new URL(VERCEL_DEPLOY_BASE);
  url.searchParams.set("repository-url", parsed.repositoryUrl);
  url.searchParams.set("project-name", parsed.projectName);
  if (parsed.envNames.length > 0) {
    url.searchParams.set("env", parsed.envNames.join(","));
    url.searchParams.set("envDescription", parsed.envDescription);
    url.searchParams.set("envLink", parsed.envLink);
  }
  return url.toString();
}

export const DeployHandoffSchema = z.strictObject({
  repository: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  pullRequestUrl: z.url({ protocol: /^https$/ }).nullable(),
  deployUrl: z.url({ protocol: /^https$/ }).nullable(),
  env: z.array(EnvVarSpecSchema).max(24),
  steps: z.array(z.string().trim().min(3).max(300)).min(1).max(12),
});
export type DeployHandoff = z.infer<typeof DeployHandoffSchema>;

export const SMOKE_STEP_KINDS = ["visit", "sign-in", "api", "checkout", "exec"] as const;

export const SmokeStepSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("visit"),
    path: z.string().regex(/^\/[A-Za-z0-9/_-]{0,120}$/),
    expectStatus: z.number().int().min(200).max(399),
    expectText: z.string().min(1).max(120).optional(),
  }),
  z.strictObject({
    kind: z.literal("sign-in"),
    seededUser: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  }),
  z.strictObject({
    kind: z.literal("api"),
    method: z.enum(["GET", "POST"]),
    path: z.string().regex(/^\/api\/[A-Za-z0-9/_-]{0,120}$/),
    expectStatus: z.number().int().min(200).max(499),
  }),
  z.strictObject({ kind: z.literal("checkout"), expect: z.literal("stub-success") }),
  z.strictObject({
    kind: z.literal("exec"),
    args: z
      .array(z.string().regex(/^[A-Za-z0-9@._:/=+,-]{1,120}$/))
      .min(1)
      .max(8)
      .refine((args) => /^(?:[a-z0-9_-]+\/){0,3}[a-z0-9_-]+\.(?:m?js|cjs)$/.test(args[0] ?? ""), {
        error: "An exec step runs a built script file with node",
      }),
    expectExit: z.number().int().min(0).max(255),
  }),
]);
export type SmokeStep = z.infer<typeof SmokeStepSchema>;

export const SmokePlanSchema = z.strictObject({
  steps: z.array(SmokeStepSchema).min(1).max(20),
});
export type SmokePlan = z.infer<typeof SmokePlanSchema>;

export const SmokeResultSchema = z.strictObject({
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  steps: z
    .array(
      z.strictObject({
        index: z.number().int().nonnegative(),
        ok: z.boolean(),
        detail: z.string().max(300),
      }),
    )
    .max(20),
});
export type SmokeResult = z.infer<typeof SmokeResultSchema>;

export const STUDIO_FULLSTACK_COPY = {
  previewData:
    "This preview runs in a temporary sandbox with made-up users and data. Payments use a test stub: nothing is charged and no card is ever asked for.",
  noSecrets:
    "Delegate never asks for your keys. You add them in your own Vercel project after the pull request is merged; the names are listed below.",
  envMissing:
    "The code reads an environment variable the project does not declare, so it cannot go live yet. The variable is named below.",
  secretInCode:
    "The code contains something that looks like a real key. It was stopped before any pull request was opened.",
  goLiveNeedsGithub:
    "Going live opens a pull request in your own GitHub repository, so it needs a connected GitHub account. You can download the project now.",
  deployButton:
    "Deploy to Vercel creates the project in your own free Vercel account and asks you for each variable listed. Your database, sign-in and payment keys stay with you.",
  smokeFailed:
    "The app built, but the end-to-end check against the preview failed at the step shown. The last version that passed is kept.",
} as const;
