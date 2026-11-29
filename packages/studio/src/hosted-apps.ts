import { z } from "zod";

import { HostingTierSchema, LogLineSchema } from "./hosting";

export const HOSTED_APP_STATUSES = ["deploying", "live", "failed", "suspended", "claimed"] as const;
export const HostedAppStatusSchema = z.enum(HOSTED_APP_STATUSES);
export type HostedAppStatus = z.infer<typeof HostedAppStatusSchema>;

export const HOSTED_DEPLOY_TRIGGERS = ["host", "auto", "manual", "rollback"] as const;
export const HostedDeployTriggerSchema = z.enum(HOSTED_DEPLOY_TRIGGERS);
export type HostedDeployTrigger = z.infer<typeof HostedDeployTriggerSchema>;

export const HOSTED_DEPLOY_STATUSES = [
  "uploading",
  "building",
  "ready",
  "failed",
  "blocked",
] as const;
export const HostedDeployStatusSchema = z.enum(HOSTED_DEPLOY_STATUSES);
export type HostedDeployStatus = z.infer<typeof HostedDeployStatusSchema>;

export const VERCEL_HOBBY_LIMITS = {
  projects: 200,
  deploymentsPerDay: 100,
  buildsPerHour: 100,
  concurrentBuilds: 1,
  buildMinutesPerDeployment: 45,
  staticUploadMegabytes: 100,
  filesPerDeployment: 15_000,
  domainsPerProject: 50,
  fastDataTransferGigabytesPerMonth: 100,
  cdnRequestsPerMonth: 1_000_000,
} as const;

export const HOSTED_APP_LIMITS = {
  appsPerWorkspace: 3,
  appsPerAddress: 5,
  appsInAll: 180,
  deploysPerWorkspaceDay: 10,
  deploysPerAddressDay: 15,
  deploysInAllDay: 90,
  customDomainsPerApp: 3,
  reportsToSuspend: 3,
  claimHours: 24,
} as const;

export const HostedAppSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  tier: HostingTierSchema,
  name: z.string().min(1).max(63),
  status: HostedAppStatusSchema,
  url: z.string().nullable(),
  versionId: z.uuid().nullable(),
  versionNumber: z.number().int().nonnegative().nullable(),
  lastError: z.string().nullable(),
  claimIssuedAt: z.iso.datetime({ offset: true }).nullable(),
  claimedAt: z.iso.datetime({ offset: true }).nullable(),
  suspendedAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  lastDeployAt: z.iso.datetime({ offset: true }).nullable(),
});
export type HostedApp = z.infer<typeof HostedAppSchema>;

export const HostedDeploySchema = z.strictObject({
  id: z.uuid(),
  versionId: z.uuid(),
  versionNumber: z.number().int().nonnegative(),
  trigger: HostedDeployTriggerSchema,
  status: HostedDeployStatusSchema,
  deploymentId: z.string().nullable(),
  url: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type HostedDeploy = z.infer<typeof HostedDeploySchema>;

export const HostedAppStateSchema = z.strictObject({
  available: z.boolean(),
  eligible: z.boolean(),
  ineligibleReason: z.string().nullable(),
  address: z.string(),
  head: z
    .strictObject({ id: z.uuid(), number: z.number().int().nonnegative(), approved: z.boolean() })
    .nullable(),
  app: HostedAppSchema.nullable(),
  deploys: z.array(HostedDeploySchema),
  logs: z.array(LogLineSchema),
});
export type HostedAppState = z.infer<typeof HostedAppStateSchema>;

export const HostedClaimSchema = z.strictObject({
  claimUrl: z.url(),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type HostedClaim = z.infer<typeof HostedClaimSchema>;

export const HOSTED_APP_COPY = {
  button: "Host your Project",
  notSetUp:
    "Hosting isn't set up on this Delegate yet: the owner has not added a hosting token. Nothing was deployed. You can still deploy to your own Vercel account under Advanced.",
  notSetUpStatus:
    "One-click hosting isn't set up on this Delegate: its owner has not added a hosting token (DELEGATE_HOSTING_TOKEN), so nothing can be hosted here yet. You can still deploy to your own Vercel account under Advanced.",
  notStatic:
    "One-click hosting covers websites that build to static files (Studio sites and Vite apps). A server app can be deployed to your own Vercel account under Advanced.",
  notApproved: "Only a version whose checks passed can be hosted.",
  noBuild: "This version has no saved build to host yet. Build it again, then host it.",
  suspended:
    "This app was suspended after reports from visitors, so Delegate no longer serves it and it cannot be hosted again.",
  claimed: "Moved to your Vercel account. Delegate no longer hosts or redeploys it.",
  claimedNext:
    "To keep deploying new versions into it, connect your Vercel account under Advanced; Delegate finds the project there by name.",
  lifetime:
    "Hosted apps stay online with no expiry and redeploy on every new approved version. The Studio project is kept as long as the app is hosted.",
  claimHelp:
    "Claiming moves this app to a Vercel account you own. You sign in or sign up on Vercel at that moment. The claim link works once, for 24 hours, and anyone holding it can claim the app.",
  unhostConfirm:
    "Unhosting deletes the Vercel project and takes the address offline. The Studio project goes back to the normal 90-day retention.",
  badge: "Made with Delegate",
  report: "Report",
  blocked: "The safety check blocked this version, so nothing was deployed.",
  encryption:
    "Claiming needs DELEGATE_ENCRYPTION_KEY on this Delegate to seal the callback secret, and it is not set.",
} as const;

const NAME_LIMIT = 63;

export function hostedAppSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug === "" ? "app" : slug;
}

export function hostedAppName(projectName: string, suffix: string | null): string {
  const base = `dlg-${hostedAppSlug(projectName)}`;
  const named = suffix === null ? base : `${base}-${suffix}`;
  return named.slice(0, NAME_LIMIT).replace(/-+$/g, "");
}

export function hostedAppUrl(name: string): string {
  return `https://${name}.vercel.app`;
}

export function vercelClaimUrl(code: string, returnUrl: string): string {
  const url = new URL("https://vercel.com/claim-deployment");
  url.searchParams.set("code", code);
  url.searchParams.set("returnUrl", returnUrl);
  return url.toString();
}

export function hostedLimitMessage(raw: string): string | null {
  const match = /hosted app limit reached: (.+)$/.exec(raw);
  if (match?.[1] === undefined) return null;
  const detail = match[1].trim();
  if (detail.endsWith("hosted apps in all"))
    return `Delegate's shared hosting is full: it holds at most ${detail.replace(" in all", "")} so every app stays inside the hosting account's free plan. A place opens only when an app is unhosted or claimed. You can still deploy to your own Vercel account under Advanced.`;
  if (detail.endsWith("deploys a day in all"))
    return `Delegate's hosting has used all ${detail.replace(" in all", "")} it allows, a cap that keeps it inside Vercel's free plan. It resets at midnight UTC. Nothing was deployed.`;
  if (detail.endsWith("per address") && detail.includes("a day"))
    return `You reached the hosting cap of ${detail}. It resets at midnight UTC. Nothing was deployed.`;
  if (detail.includes("a day"))
    return `You reached the hosting cap of ${detail}. Each deploy counts for 24 hours after it was made. Nothing was deployed.`;
  return `You reached the hosting cap of ${detail}. Unhost or claim one of your apps to host another.`;
}
