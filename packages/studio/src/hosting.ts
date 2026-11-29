import { z } from "zod";

export const HOSTING_TIERS = ["kit", "code"] as const;
export const HostingTierSchema = z.enum(HOSTING_TIERS);
export type HostingTier = z.infer<typeof HostingTierSchema>;

export const DEPLOY_TRIGGERS = ["manual", "auto", "redeploy", "rollback"] as const;
export const DeployTriggerSchema = z.enum(DEPLOY_TRIGGERS);
export type DeployTrigger = z.infer<typeof DeployTriggerSchema>;

export const DEPLOY_STATUSES = ["uploading", "building", "ready", "failed", "canceled"] as const;
export const DeployStatusSchema = z.enum(DEPLOY_STATUSES);
export type DeployStatus = z.infer<typeof DeployStatusSchema>;

export const PREVIEW_STATUSES = ["starting", "running", "stopped", "failed"] as const;
export const PreviewStatusSchema = z.enum(PREVIEW_STATUSES);
export type PreviewStatus = z.infer<typeof PreviewStatusSchema>;

export const VERCEL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;
export const VercelTokenSchema = z.string().trim().regex(VERCEL_TOKEN_PATTERN, {
  error: "A Vercel access token is 20 to 200 letters, digits, dashes or underscores.",
});

export const HostingConnectionSchema = z.strictObject({
  provider: z.literal("vercel"),
  accountName: z.string().min(1).max(200),
  username: z.string().min(1).max(100),
  teamId: z.string().min(1).max(100).nullable(),
  teamName: z.string().min(1).max(200).nullable(),
  keyTail: z.string().max(4),
  connectedAt: z.iso.datetime({ offset: true }),
});
export type HostingConnection = z.infer<typeof HostingConnectionSchema>;

export const DeployTargetSchema = z.strictObject({
  projectId: z.uuid(),
  tier: HostingTierSchema,
  providerProjectId: z.string().min(1).max(100).nullable(),
  providerProjectName: z.string().min(1).max(100).nullable(),
  autoDeploy: z.boolean(),
});
export type DeployTarget = z.infer<typeof DeployTargetSchema>;

export const DeployRecordSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  versionId: z.uuid(),
  versionNumber: z.number().int().nonnegative(),
  trigger: DeployTriggerSchema,
  status: DeployStatusSchema,
  deploymentId: z.string().min(1).max(100).nullable(),
  url: z.string().max(2048).nullable(),
  error: z.string().max(500).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type DeployRecord = z.infer<typeof DeployRecordSchema>;

export const PreviewRecordSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  tier: HostingTierSchema,
  versionId: z.uuid(),
  sandboxKind: z.enum(["local", "vercel"]),
  sandboxId: z.string().min(1).max(128).nullable(),
  port: z.number().int().min(1_024).max(65_535),
  url: z.string().max(2048).nullable(),
  status: PreviewStatusSchema,
  error: z.string().max(500).nullable(),
  startedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type PreviewRecord = z.infer<typeof PreviewRecordSchema>;

export const LogLineSchema = z.strictObject({
  at: z.number().int().nonnegative().nullable(),
  stream: z.enum(["stdout", "stderr", "info", "error"]),
  text: z.string().max(2_000),
});
export type LogLine = z.infer<typeof LogLineSchema>;

export const DOMAIN_STATUSES = ["pending", "valid", "misconfigured"] as const;
export const DomainStatusSchema = z.enum(DOMAIN_STATUSES);
export type DomainStatus = z.infer<typeof DomainStatusSchema>;

export const DnsRecordSchema = z.strictObject({
  type: z.enum(["A", "CNAME", "TXT"]),
  name: z.string().min(1).max(253),
  value: z.string().min(1).max(1_000),
  purpose: z.enum(["verify", "route"]),
});
export type DnsRecord = z.infer<typeof DnsRecordSchema>;

export const DomainViewSchema = z.strictObject({
  name: z.string().min(1).max(253),
  status: DomainStatusSchema,
  verified: z.boolean(),
  misconfigured: z.boolean(),
  records: z.array(DnsRecordSchema).max(12),
});
export type DomainView = z.infer<typeof DomainViewSchema>;

export const DomainNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, {
    error: "Enter a domain name such as shop.example.com, without https:// or a path.",
  })
  .refine((name) => !name.endsWith(".vercel.app"), {
    error: "A .vercel.app address is already given to every deployment.",
  });

export type ProjectEnvSource = (
  projectId: string,
  userId: string,
) => Promise<Record<string, string>>;

export const HOSTED_PREVIEW_MS = 30 * 60_000;

export const VERCEL_HOBBY_SANDBOX = {
  maxSessionMinutes: 45,
  activeCpuHoursPerMonth: 5,
  concurrentSandboxes: 10,
  openPorts: 15,
} as const;

export const HOSTING_COPY = {
  tokenHelp:
    "Create a token at vercel.com/account/settings/tokens with the scope set to the team (or personal account) that should own your projects.",
  connectedNote:
    "Your token is sealed per workspace, never shown again and only sent from Delegate's server to api.vercel.com.",
  notConnected:
    "Connect your Vercel account once to give each project a permanent address on your own Vercel account.",
  notDeployable:
    "A command-line tool or a browser extension is not a website, so it has no live preview or hosting. Download it from the Files tab instead.",
  previewLimits: `Live previews run in a Delegate sandbox for up to ${String(HOSTED_PREVIEW_MS / 60_000)} minutes and use made-up data unless you set environment variables. Vercel Sandbox on the Hobby plan allows ${String(VERCEL_HOBBY_SANDBOX.maxSessionMinutes)}-minute sessions, ${String(VERCEL_HOBBY_SANDBOX.activeCpuHoursPerMonth)} active CPU hours a month and ${String(VERCEL_HOBBY_SANDBOX.concurrentSandboxes)} sandboxes at once.`,
  previewPublic: "Anyone holding the preview address can open it until it stops.",
  runtimeLogs:
    "Runtime logs stream live from Vercel for the selected deployment. Vercel keeps them for a limited time that depends on your plan, so older requests may not appear.",
  envNote:
    "These environment variables are set on your Vercel project before each deploy. Edit them in the Integrations tab.",
  autoDeploy: "Deploy each new version automatically once its checks pass.",
  rollbackNote:
    "Rolling back points your production address at an earlier deployment without rebuilding it.",
} as const;

const PROJECT_NAME_LIMIT = 100;

export function deployProjectName(name: string, projectId: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const suffix = projectId.replace(/-/g, "").slice(0, 8);
  return `${slug === "" ? "studio" : slug}-${suffix}`.slice(0, PROJECT_NAME_LIMIT);
}

export function isApprovedVersion(tier: HostingTier, status: string): boolean {
  return tier === "kit" ? status === "checked" : status === "verified";
}

export const PREVIEW_KINDS = ["in_place", "sandbox", "none"] as const;

export const ProjectHostingSchema = z.strictObject({
  tier: HostingTierSchema,
  projectId: z.uuid(),
  projectName: z.string().min(1).max(200),
  deployable: z.boolean(),
  previewKind: z.enum(PREVIEW_KINDS),
  connection: HostingConnectionSchema.nullable(),
  target: DeployTargetSchema.nullable(),
  envNames: z.array(z.string().max(200)).max(100),
  dataEnvMissing: z.boolean(),
  expiresAt: z.string().nullable(),
  deploys: z.array(DeployRecordSchema).max(50),
  preview: PreviewRecordSchema.nullable(),
  head: z
    .strictObject({ id: z.uuid(), number: z.number().int().nonnegative(), approved: z.boolean() })
    .nullable(),
});
export type ProjectHosting = z.infer<typeof ProjectHostingSchema>;

export const DeployDetailSchema = z.strictObject({
  deploy: DeployRecordSchema,
  logs: z.array(LogLineSchema).max(400),
});
export type DeployDetail = z.infer<typeof DeployDetailSchema>;

export const RuntimeLogsSchema = z.strictObject({
  logs: z.array(LogLineSchema).max(400),
});

export const DomainListSchema = z.strictObject({
  defaultUrl: z.string().max(2048).nullable(),
  domains: z.array(DomainViewSchema).max(50),
});
export type DomainList = z.infer<typeof DomainListSchema>;

export const PreviewStateSchema = z.strictObject({
  preview: PreviewRecordSchema.nullable(),
  logs: z.array(LogLineSchema).max(400),
});
export type PreviewState = z.infer<typeof PreviewStateSchema>;

export const HostingSettingsSchema = z.strictObject({
  available: z.boolean(),
  connection: HostingConnectionSchema.nullable(),
});
export type HostingSettings = z.infer<typeof HostingSettingsSchema>;
