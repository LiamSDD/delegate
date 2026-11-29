import { z } from "zod";

const MINUTE = 60;
const HOUR = 3_600;
const DAY = 86_400;

export const QUOTA_SCOPES = [
  "build.workspace.hour",
  "build.ip.day",
  "change.project.hour",
  "edit.project.hour",
  "storage.ip.day",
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
  "continue.run.minute",
  "sweep.global.window",
  "code.build.workspace.hour",
  "code.build.ip.day",
  "public.publish.guest.day",
  "public.publish.ip.day",
  "public.publish.global.day",
  "public.report.reporter.day",
  "public.view.link.day",
  "data.owner.minute",
  "data.key.minute",
  "data.public.minute",
  "data.auth.ip.minute",
  "data.auth.email.hour",
  "data.reset.email.hour",
  "workspace.ip.day",
  "ask.ip.hour",
  "ask.global.minute",
  "data.project.day",
  "data.insert.ip.hour",
  "analytics.ip.minute",
  "data.query.minute",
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
  "edit.project.hour": { windowSeconds: HOUR, limit: 240, guestLimit: 120 },
  "storage.ip.day": { windowSeconds: DAY, limit: 8_192, guestLimit: 4_096 },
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
  "continue.run.minute": { windowSeconds: MINUTE, limit: 4 },
  "sweep.global.window": { windowSeconds: 10 * MINUTE, limit: 1 },
  "code.build.workspace.hour": { windowSeconds: HOUR, limit: 6, guestLimit: 2 },
  "code.build.ip.day": { windowSeconds: DAY, limit: 4 },
  "public.publish.guest.day": { windowSeconds: DAY, limit: 3 },
  "public.publish.ip.day": { windowSeconds: DAY, limit: 4 },
  "public.publish.global.day": { windowSeconds: DAY, limit: 150 },
  "public.report.reporter.day": { windowSeconds: DAY, limit: 5 },
  "public.view.link.day": { windowSeconds: DAY, limit: 5_000 },
  "data.owner.minute": { windowSeconds: MINUTE, limit: 300 },
  "data.key.minute": { windowSeconds: MINUTE, limit: 600 },
  "data.public.minute": { windowSeconds: MINUTE, limit: 120 },
  "data.auth.ip.minute": { windowSeconds: MINUTE, limit: 20 },
  "data.auth.email.hour": { windowSeconds: HOUR, limit: 20 },
  "data.reset.email.hour": { windowSeconds: HOUR, limit: 3 },
  "workspace.ip.day": { windowSeconds: DAY, limit: 60 },
  "ask.ip.hour": { windowSeconds: HOUR, limit: 120 },
  "ask.global.minute": { windowSeconds: MINUTE, limit: 120 },
  "data.project.day": { windowSeconds: DAY, limit: 100_000 },
  "data.insert.ip.hour": { windowSeconds: HOUR, limit: 30 },
  "analytics.ip.minute": { windowSeconds: MINUTE, limit: 120 },
  "data.query.minute": { windowSeconds: MINUTE, limit: 30 },
};

export const AI_GATEWAY_QUOTA_ORDER = [
  "ai.key-ip.minute",
  "ai.ip.hour",
  "ai.project.day",
  "ai.global.minute",
  "ai.global.day",
] as const satisfies readonly QuotaScope[];

export const SHARED_QUOTA_SCOPES: readonly QuotaScope[] = ["ai.global.minute", "ai.global.day"];

export const STORAGE_QUOTA_UNIT_BYTES = 1_024;

export function storageQuotaCost(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / STORAGE_QUOTA_UNIT_BYTES));
}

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

export interface QuotaTake {
  scope: QuotaScope;
  subject: string;
  limit: number;
  windowSeconds: number;
  cost?: number;
}

export const QuotaBatchDecisionSchema = z.strictObject({
  allowed: z.boolean(),
  refused: QuotaDecisionSchema.nullable(),
  decisions: z.array(QuotaDecisionSchema).max(8),
});
export type QuotaBatchDecision = z.infer<typeof QuotaBatchDecisionSchema>;

export const QUOTA_BATCH_MAX = 8;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/;
export const UNKNOWN_ADDRESS = "unknown";

function ipv4(candidate: string): string | null {
  const match = IPV4.exec(candidate);
  if (match === null) return null;
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= 255) ? parts.join(".") : null;
}

function ipv6Groups(candidate: string): number[] | null {
  const halves = candidate.split("::");
  if (halves.length > 2) return null;
  const parse = (half: string): number[] | null => {
    if (half === "") return [];
    const groups: number[] = [];
    const pieces = half.split(":");
    for (const [index, piece] of pieces.entries()) {
      if (index === pieces.length - 1 && piece.includes(".")) {
        const dotted = ipv4(piece);
        if (dotted === null) return null;
        const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);
        groups.push(a * 256 + b, c * 256 + d);
      } else if (IPV6_GROUP.test(piece)) groups.push(Number.parseInt(piece, 16));
      else return null;
    }
    return groups;
  };
  const head = parse(halves[0] ?? "");
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  return missing < 1 ? null : [...head, ...Array<number>(missing).fill(0), ...tail];
}

export function quotaAddress(raw: string | null | undefined): string {
  let candidate = (raw ?? "").trim().toLowerCase();
  if (candidate.startsWith("[")) candidate = candidate.slice(1, candidate.indexOf("]"));
  const zone = candidate.indexOf("%");
  if (zone !== -1) candidate = candidate.slice(0, zone);
  const plain = ipv4(candidate) ?? ipv4(candidate.replace(/:\d{1,5}$/, ""));
  if (plain !== null) return plain;
  const groups = ipv6Groups(candidate);
  if (groups === null) return UNKNOWN_ADDRESS;
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

export function quotaWindowStart(nowMs: number, windowSeconds: number): number {
  const windowMs = windowSeconds * 1_000;
  return Math.floor(nowMs / windowMs) * windowMs;
}

export function retryAfterSeconds(decision: QuotaDecision, nowMs: number): number {
  return Math.max(1, Math.ceil((Date.parse(decision.resetsAt) - nowMs) / 1_000));
}
