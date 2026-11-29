import { z } from "zod";

import { Sha256Schema, SlugSchema } from "./ids";
import { CheckSummarySchema, type CheckSummary } from "./version";

export const CHECK_TIERS = ["static", "browser"] as const;
export const CheckTierSchema = z.enum(CHECK_TIERS);
export type CheckTier = z.infer<typeof CheckTierSchema>;

export const CHECK_IDS = [
  "spec.valid",
  "compile.deterministic",
  "compile.size",
  "html.wellformed",
  "html.headings",
  "html.landmarks",
  "links.internal",
  "links.allowed",
  "a11y.labels",
  "a11y.alt-text",
  "a11y.contrast",
  "content.placeholders",
  "content.overflow",
  "content.sample-labelled",
  "content.invented-proof",
  "content.claims-scope",
  "seo.meta",
  "seo.titles-unique",
  "requirements.covered",
  "safety.executable-set",
  "safety.no-remote-resources",
  "safety.no-credential-fields",
  "safety.no-external-form-action",
  "app.references",
  "app.scenarios",
  "browser.console-errors",
  "browser.overflow",
  "browser.interactions",
] as const;
export const CheckIdSchema = z.enum(CHECK_IDS);
export type CheckId = z.infer<typeof CheckIdSchema>;

export const BROWSER_CHECK_IDS: readonly CheckId[] = [
  "browser.console-errors",
  "browser.overflow",
  "browser.interactions",
];

export const CHECK_STATUSES = ["pass", "fail", "warn", "skipped"] as const;

export const CheckResultSchema = z.strictObject({
  id: CheckIdSchema,
  tier: CheckTierSchema,
  status: z.enum(CHECK_STATUSES),
  title: z.string().min(1).max(80),
  evidence: z.string().max(400),
  measured: z.union([z.number(), z.string().max(80)]).optional(),
  pageId: SlugSchema.optional(),
  blockId: SlugSchema.optional(),
  slot: z.string().max(40).optional(),
  fixable: z.boolean(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const VerificationReportSchema = z.strictObject({
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  checkerVersion: z.number().int().positive(),
  round: z.number().int().nonnegative(),
  results: z.array(CheckResultSchema).max(400),
  summary: CheckSummarySchema,
  gate: z.enum(["pass", "fail"]),
  browser: z.enum(["not_reported", "reported"]),
});
export type VerificationReport = z.infer<typeof VerificationReportSchema>;

export function summariseChecks(results: readonly CheckResult[]): CheckSummary {
  const summary: CheckSummary = { passed: 0, failed: 0, warned: 0, skipped: 0 };
  for (const result of results) {
    if (result.status === "pass") summary.passed += 1;
    else if (result.status === "fail") summary.failed += 1;
    else if (result.status === "warn") summary.warned += 1;
    else summary.skipped += 1;
  }
  return summary;
}

export function gateOf(results: readonly CheckResult[]): "pass" | "fail" {
  return results.some((result) => result.tier === "static" && result.status === "fail")
    ? "fail"
    : "pass";
}

export const BrowserProbeSchema = z.strictObject({
  outputHash: Sha256Schema,
  width: z.number().int().min(240).max(3840),
  consoleErrors: z.number().int().nonnegative().max(999),
  overflowing: z.boolean(),
  readyMs: z.number().int().nonnegative().max(600_000),
  interactions: z
    .array(z.strictObject({ blockId: SlugSchema, name: z.string().max(60), passed: z.boolean() }))
    .max(40),
});
export type BrowserProbe = z.infer<typeof BrowserProbeSchema>;

export const PUBLISH_RULES = [
  "executable-set",
  "remote-resource",
  "credential-field",
  "payment-field",
  "identity-field",
  "one-time-code-field",
  "external-form-action",
  "brand-login",
  "link-scheme",
  "link-shortener",
  "link-lookalike",
  "hidden-text",
  "static-checks-failed",
  "model-flag",
] as const;
export const PublishRuleSchema = z.enum(PUBLISH_RULES);
export type PublishRule = z.infer<typeof PublishRuleSchema>;

export const PublishFindingSchema = z.strictObject({
  rule: PublishRuleSchema,
  severity: z.enum(["block", "warn"]),
  detail: z.string().min(1).max(300),
  pageId: SlugSchema.optional(),
  blockId: SlugSchema.optional(),
  source: z.enum(["code", "model"]),
});
export type PublishFinding = z.infer<typeof PublishFindingSchema>;

export const PublishVerdictSchema = z.strictObject({
  specHash: Sha256Schema,
  outputHash: Sha256Schema,
  gateVersion: z.number().int().positive(),
  allowed: z.boolean(),
  findings: z.array(PublishFindingSchema).max(100),
  outboundHosts: z.array(z.string().min(1).max(253)).max(100),
});
export type PublishVerdict = z.infer<typeof PublishVerdictSchema>;

export function verdictAllows(findings: readonly PublishFinding[]): boolean {
  return !findings.some((finding) => finding.severity === "block");
}
