import { randomBytes, randomUUID } from "node:crypto";

import { createGuestWorkspace, withTenant, workspaces } from "@delegate/db";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { AppDatabase } from "./db";
import { msUntil, takeGlobalQuota } from "./quota";
import {
  type GuestSession,
  MIN_SECRET_LENGTH,
  needsRefresh,
  readSessionClaims,
  verifySession,
} from "./session-cookie";

export {
  type GuestSession,
  readSessionClaims,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_REFRESH_SECONDS,
  type SessionCookieOptions,
  sessionCookieOptions,
  signSession,
  verifySession,
} from "./session-cookie";

const sessionEnvSchema = z.object({
  NODE_ENV: z.string().optional(),
  DELEGATE_SESSION_SECRET: z.string().optional(),
});

export function resolveSessionSecret(
  env: Record<string, string | undefined>,
  warn: (message: string) => void = console.warn,
): string {
  const parsed = sessionEnvSchema.parse(env);
  const secret = parsed.DELEGATE_SESSION_SECRET ?? "";
  if (secret !== "") {
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`DELEGATE_SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
    }
    return secret;
  }
  if (parsed.NODE_ENV === "production") {
    throw new Error("DELEGATE_SESSION_SECRET is required in production");
  }
  warn(
    "DELEGATE_SESSION_SECRET is not set: using a random per-process secret, so sessions reset when the server restarts.",
  );
  return randomBytes(32).toString("base64url");
}

const secretHolder = globalThis as typeof globalThis & { __delegateSessionSecret?: string };

export function sessionSecret(): string {
  secretHolder.__delegateSessionSecret ??= resolveSessionSecret(process.env);
  return secretHolder.__delegateSessionSecret;
}

export interface RateLimiter {
  take(key: string): { ok: true; remaining: number } | { ok: false; retryAfterMs: number };
}

export const RATE_LIMITER_MAX_KEYS = 10_000;

export interface InspectableRateLimiter extends RateLimiter {
  size(): number;
}

export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
  maxKeys?: number;
}): InspectableRateLimiter {
  const now = options.now ?? Date.now;
  const maxKeys = options.maxKeys ?? RATE_LIMITER_MAX_KEYS;
  const hits = new Map<string, number[]>();
  let lastSweep = now();
  const live = (times: readonly number[], at: number) =>
    times.filter((time) => at - time < options.windowMs);

  const sweep = (at: number) => {
    lastSweep = at;
    for (const [key, times] of hits) {
      const recent = live(times, at);
      if (recent.length === 0) hits.delete(key);
      else hits.set(key, recent);
    }
  };

  const makeRoom = (at: number) => {
    sweep(at);
    while (hits.size >= maxKeys) {
      const oldest = hits.keys().next();
      if (oldest.done === true) return;
      hits.delete(oldest.value);
    }
  };

  return {
    take(key) {
      const at = now();
      if (at - lastSweep >= options.windowMs) sweep(at);
      const stored = hits.get(key);
      const recent = live(stored ?? [], at);
      if (recent.length >= options.limit) {
        hits.set(key, recent);
        const oldest = recent[0] ?? at;
        return { ok: false, retryAfterMs: oldest + options.windowMs - at };
      }
      if (stored === undefined && hits.size >= maxKeys) makeRoom(at);
      recent.push(at);
      hits.delete(key);
      hits.set(key, recent);
      return { ok: true, remaining: options.limit - recent.length };
    },
    size() {
      return hits.size;
    },
  };
}

export const GUEST_RUNS_PER_HOUR = 5;
export const NETWORK_RUNS_PER_HOUR = 20;

const limiterHolder = globalThis as typeof globalThis & {
  __delegateRunLimiter?: RateLimiter;
  __delegateNetworkLimiter?: RateLimiter;
};

export function networkRunLimiter(): RateLimiter {
  limiterHolder.__delegateNetworkLimiter ??= createRateLimiter({
    limit: NETWORK_RUNS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });
  return limiterHolder.__delegateNetworkLimiter;
}

export function guestRunLimiter(): RateLimiter {
  limiterHolder.__delegateRunLimiter ??= createRateLimiter({
    limit: GUEST_RUNS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });
  return limiterHolder.__delegateRunLimiter;
}

export function createGuest(app: AppDatabase): Promise<GuestSession> {
  return createGuestWorkspace(app.db);
}

export async function isLiveSession(app: AppDatabase, session: GuestSession): Promise<boolean> {
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, session.workspaceId)),
  );
  return rows.length === 1;
}

export class GuestLimitError extends Error {
  constructor(readonly retryAfterMs: number) {
    super("too many new workspaces from this address");
    this.name = "GuestLimitError";
  }
}

export interface ResolveGuestOptions {
  now?: Date;
  address?: string;
}

export interface ResolvedGuest {
  session: GuestSession;
  issued: boolean;
}

export async function peekGuest(
  app: AppDatabase,
  cookieValue: string | undefined,
  secret: string,
  now: Date = new Date(),
): Promise<ResolvedGuest | null> {
  const claims = readSessionClaims(cookieValue, secret);
  if (claims === null || !(await isLiveSession(app, claims.session))) return null;
  return { session: claims.session, issued: needsRefresh(claims, now) };
}

export async function resolveGuest(
  app: AppDatabase,
  cookieValue: string | undefined,
  secret: string,
  options: ResolveGuestOptions = {},
): Promise<ResolvedGuest> {
  const now = options.now ?? new Date();
  const existing = await peekGuest(app, cookieValue, secret, now);
  if (existing !== null) return existing;
  if (options.address !== undefined) {
    const quota = await takeGlobalQuota(app, "workspace.ip.day", options.address);
    if (!quota.allowed) throw new GuestLimitError(msUntil(quota.resetsAt, now));
  }
  return { session: await createGuest(app), issued: true };
}

export function unsavedGuest(): GuestSession {
  return { userId: randomUUID(), workspaceId: randomUUID() };
}

export async function readGuest(
  app: AppDatabase,
  cookieValue: string | undefined,
  secret: string,
): Promise<GuestSession | null> {
  const existing = verifySession(cookieValue, secret);
  if (existing === null) return null;
  return (await isLiveSession(app, existing)) ? existing : null;
}
