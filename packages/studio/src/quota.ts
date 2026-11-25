import { z } from "zod";

const MINUTE = 60;
const HOUR = 3_600;
const DAY = 86_400;

export const QUOTA_SCOPES = [
  "build.workspace.hour",
  "build.ip.day",
  "change.project.hour",
  "publish.workspace.day",
  "publish.github-user.day",
  "report.reporter.day",
  "view.publication.day",
  "export.workspace.hour",
  "ai.key-ip.minute",
  "ai.ip.hour",
  "ai.project.day",
  "ai.global.minute",
  "ai.global.day",
] as const;
export const QuotaScopeSchema = z.enum(QUOTA_SCOPES);
export type QuotaScope = z.infer<typeof QuotaScopeSchema>;

export interface QuotaRule {
  windowSeconds: number;
  limit: number;
  guestLimit?: number;
}

export const STUDIO_QUOTAS: Record<QuotaScope, QuotaRule> = {
  "build.workspace.hour": { windowSeconds: HOUR, limit: 12, guestLimit: 6 },
  "build.ip.day": { windowSeconds: DAY, limit: 40 },
  "change.project.hour": { windowSeconds: HOUR, limit: 40, guestLimit: 20 },
  "publish.workspace.day": { windowSeconds: DAY, limit: 6 },
  "publish.github-user.day": { windowSeconds: DAY, limit: 6 },
  "report.reporter.day": { windowSeconds: DAY, limit: 5 },
  "view.publication.day": { windowSeconds: DAY, limit: 5_000 },
  "export.workspace.hour": { windowSeconds: HOUR, limit: 30 },
  "ai.key-ip.minute": { windowSeconds: MINUTE, limit: 10 },
  "ai.ip.hour": { windowSeconds: HOUR, limit: 30 },
  "ai.project.day": { windowSeconds: DAY, limit: 200, guestLimit: 100 },
  "ai.global.minute": { windowSeconds: MINUTE, limit: 10 },
  "ai.global.day": { windowSeconds: DAY, limit: 2_000 },
};

export const AI_GATEWAY_SHARE_OF_MODEL_BUDGET = 0.25;

export function quotaLimit(scope: QuotaScope, guest: boolean): number {
  const rule = STUDIO_QUOTAS[scope];
  return guest ? (rule.guestLimit ?? rule.limit) : rule.limit;
}

export const QuotaSubjectSchema = z.string().min(1).max(200);

export const QuotaDecisionSchema = z.strictObject({
  allowed: z.boolean(),
  scope: QuotaScopeSchema,
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  resetsAt: z.iso.datetime({ offset: true }),
});
export type QuotaDecision = z.infer<typeof QuotaDecisionSchema>;

export function quotaWindowStart(nowMs: number, windowSeconds: number): number {
  const windowMs = windowSeconds * 1_000;
  return Math.floor(nowMs / windowMs) * windowMs;
}

export function retryAfterSeconds(decision: QuotaDecision, nowMs: number): number {
  return Math.max(1, Math.ceil((Date.parse(decision.resetsAt) - nowMs) / 1_000));
}
