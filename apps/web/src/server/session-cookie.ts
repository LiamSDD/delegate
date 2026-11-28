import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { RETENTION_DAYS } from "@/lib/retention";

export const SESSION_COOKIE = "delegate_session";
export const SESSION_MAX_AGE_SECONDS = RETENTION_DAYS * 24 * 60 * 60;
export const SESSION_REFRESH_SECONDS = 24 * 60 * 60;
export const MIN_SECRET_LENGTH = 32;

export interface GuestSession {
  userId: string;
  workspaceId: string;
}

export interface SessionClaims {
  session: GuestSession;
  issuedAt: Date;
}

const cookiePayloadSchema = z.strictObject({
  v: z.literal(1),
  u: z.uuid(),
  w: z.uuid(),
  iat: z.int().nonnegative(),
});

function mac(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload, "utf8").digest();
}

export function signSession(session: GuestSession, secret: string, now = new Date()): string {
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      u: session.userId,
      w: session.workspaceId,
      iat: Math.floor(now.getTime() / 1000),
    }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${mac(payload, secret).toString("base64url")}`;
}

export function readSessionClaims(value: string | undefined, secret: string): SessionClaims | null {
  if (value === undefined) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (payload === undefined || signature === undefined || payload === "") return null;
  const expected = mac(payload, secret);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = cookiePayloadSchema.safeParse(decoded);
  if (!parsed.success) return null;
  return {
    session: { userId: parsed.data.u, workspaceId: parsed.data.w },
    issuedAt: new Date(parsed.data.iat * 1000),
  };
}

export function verifySession(value: string | undefined, secret: string): GuestSession | null {
  return readSessionClaims(value, secret)?.session ?? null;
}

export function needsRefresh(claims: SessionClaims, now = new Date()): boolean {
  return now.getTime() - claims.issuedAt.getTime() >= SESSION_REFRESH_SECONDS * 1000;
}

export function refreshedSessionCookie(
  value: string | undefined,
  secret: string | null,
  now = new Date(),
): string | null {
  if (secret === null || secret.length < MIN_SECRET_LENGTH) return null;
  const claims = readSessionClaims(value, secret);
  if (claims === null || !needsRefresh(claims, now)) return null;
  return signSession(claims.session, secret, now);
}

export interface SessionCookieOptions {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
}

export function sessionCookieOptions(production: boolean): SessionCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: production,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}
