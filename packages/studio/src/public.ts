import { z } from "zod";

import { KitVersionSchema, Sha256Schema } from "./ids";
import { PublicationSlugSchema, REPORT_REASONS } from "./ship";

export const STUDIO_PUBLIC_ORIGIN_ENV = "STUDIO_PUBLIC_ORIGIN" as const;
export const STUDIO_PUBLIC_PLAYBOOK_KEY = "studio-public" as const;

export type PublicOriginConfig =
  { enabled: true; origin: string } | { enabled: false; reason: "unset" | "invalid" | "same-site" };

const PLAIN_HTTPS_ORIGIN =
  /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
const LOCAL_ORIGIN = /^http:\/\/([a-z0-9-]+\.localhost|localhost|127\.0\.0\.1)(?::(\d{2,5}))?$/;

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function publicOriginConfig(input: {
  value: string | undefined;
  appOrigin: string;
  production: boolean;
}): PublicOriginConfig {
  const value = input.value?.trim().replace(/\/$/, "").toLowerCase();
  if (value === undefined || value === "") return { enabled: false, reason: "unset" };
  const plain = PLAIN_HTTPS_ORIGIN.test(value) || (!input.production && LOCAL_ORIGIN.test(value));
  if (!plain) return { enabled: false, reason: "invalid" };
  const publicHost = hostOf(value);
  const appHost = hostOf(input.appOrigin);
  if (publicHost === null || appHost === null) return { enabled: false, reason: "invalid" };
  const sameSite =
    publicHost === appHost ||
    publicHost.endsWith(`.${appHost}`) ||
    appHost.endsWith(`.${publicHost}`) ||
    value === input.appOrigin.toLowerCase();
  if (sameSite) return { enabled: false, reason: "same-site" };
  return { enabled: true, origin: value };
}

export const PUBLIC_LINK_LIMITS = {
  guestHours: 72,
  livePerGuest: 2,
  livePerAddress: 3,
  liveGlobal: 300,
  publishPerGuestDay: 3,
  publishPerAddressDay: 4,
  publishGlobalDay: 150,
  reportsToSuspend: 3,
  reportsStored: 50,
  reportsPerReporterDay: 5,
  cdnSeconds: 60,
} as const;

export const PUBLIC_SCAN_RULES = [
  "credential-input",
  "payment-input",
  "identity-input",
  "external-form-action",
  "remote-script",
  "inline-handler",
  "brand-impersonation",
  "external-link-lookalike",
  "hidden-text",
  "not-kit-output",
] as const;
export const PublicScanRuleSchema = z.enum(PUBLIC_SCAN_RULES);
export type PublicScanRule = z.infer<typeof PublicScanRuleSchema>;

export const PUBLIC_SCAN_BLOCKING: Readonly<Record<PublicScanRule, "block" | "private-only">> = {
  "credential-input": "block",
  "payment-input": "block",
  "identity-input": "block",
  "external-form-action": "block",
  "remote-script": "block",
  "inline-handler": "block",
  "brand-impersonation": "block",
  "external-link-lookalike": "private-only",
  "hidden-text": "private-only",
  "not-kit-output": "block",
};

export const PublicScanFindingSchema = z.strictObject({
  rule: PublicScanRuleSchema,
  path: z.string().min(1).max(160),
  pageId: z.string().max(32).nullable(),
  blockId: z.string().max(32).nullable(),
  evidence: z.string().max(200),
});
export type PublicScanFinding = z.infer<typeof PublicScanFindingSchema>;

export const PUBLIC_SCAN_VERDICTS = ["publish", "private-only", "blocked"] as const;
export const PublicScanVerdictSchema = z.enum(PUBLIC_SCAN_VERDICTS);
export type PublicScanVerdict = z.infer<typeof PublicScanVerdictSchema>;

export const PublicScanResultSchema = z.strictObject({
  scannerVersion: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  verdict: PublicScanVerdictSchema,
  findings: z.array(PublicScanFindingSchema).max(60),
});
export type PublicScanResult = z.infer<typeof PublicScanResultSchema>;

export function publicScanVerdict(
  findings: readonly Pick<PublicScanFinding, "rule">[],
): PublicScanVerdict {
  if (findings.some((finding) => PUBLIC_SCAN_BLOCKING[finding.rule] === "block")) return "blocked";
  return findings.length > 0 ? "private-only" : "publish";
}

export const PUBLIC_LINK_STATUSES = ["live", "suspended", "expired", "removed"] as const;
export const PublicLinkStatusSchema = z.enum(PUBLIC_LINK_STATUSES);
export type PublicLinkStatus = z.infer<typeof PublicLinkStatusSchema>;

export const PublicLinkSchema = z.strictObject({
  id: z.uuid(),
  slug: PublicationSlugSchema,
  projectId: z.uuid(),
  versionId: z.uuid(),
  workspaceId: z.uuid(),
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  kitVersion: KitVersionSchema,
  runId: z.uuid(),
  status: PublicLinkStatusSchema,
  reports: z.number().int().nonnegative(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type PublicLink = z.infer<typeof PublicLinkSchema>;

export const StudioPublicInputSchema = z.strictObject({
  projectId: z.uuid(),
  versionId: z.uuid(),
});
export type StudioPublicInput = z.infer<typeof StudioPublicInputSchema>;

export const PublicLinkResultSchema = z.strictObject({
  link: PublicLinkSchema.nullable(),
  url: z.url({ protocol: /^https?$/ }).nullable(),
  scan: PublicScanResultSchema,
});
export type PublicLinkResult = z.infer<typeof PublicLinkResultSchema>;

export const PublicReportRequestSchema = z.strictObject({
  reason: z.enum(REPORT_REASONS),
  note: z.string().trim().max(500).optional(),
});
export type PublicReportRequest = z.infer<typeof PublicReportRequestSchema>;

export function publicLinkExpiry(now: Date): Date {
  return new Date(now.getTime() + PUBLIC_LINK_LIMITS.guestHours * 3_600_000);
}

export const PUBLIC_ORIGIN_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

export const PUBLIC_ROBOTS_TXT = "User-agent: *\nDisallow: /\n" as const;

export const STUDIO_PUBLIC_COPY = {
  banner:
    "User-generated page, made with Delegate. Delegate did not write or check what it says. Do not enter passwords or payment details.",
  report: "Report this page",
  expiry: "This page was published by a guest and is deleted 72 hours after it went up.",
  originUnset:
    "Public links for guests are switched off on this deployment: they need a separate site address, which is not configured. Download the project or connect GitHub to share it.",
  scanBlocked:
    "This page cannot be published as a public link because the safety scan found something public pages may not contain. The findings are listed; the private preview and the download still work.",
  scanPrivateOnly:
    "The safety scan flagged parts of this page, so it stays private. Fix the flagged parts and try again, or download it.",
  quota:
    "You have published as many public pages as one day allows. Existing links keep working until they expire.",
  suspended: "This page was taken down after reports from visitors.",
  kitOnly:
    "Public links are for pages built with the kit. Code projects can be downloaded or opened as a pull request in your own GitHub account.",
  consent:
    "Publishing puts these exact pages on a public address for 72 hours. Your approval is your consent, not a safety review; visitors can report the page.",
} as const;
