import { STUDIO_COPY } from "@delegate/studio";

import { isStudioEnabled, type StudioEnv, type StudioFeature } from "@/flags";

import {
  type ApiDeps,
  isSameOrigin,
  NO_STORE,
  readCookie,
  serializeSessionCookie,
  unauthorized,
} from "../api";
import { authenticateBearer, hasBearer } from "../api-tokens";
import type { AppDatabase } from "../db";
import { type GuestSession, resolveGuest, SESSION_COOKIE, signSession } from "../session";

export type StudioErrorCode =
  | "not_available"
  | "not_implemented"
  | "forbidden_origin"
  | "invalid_request"
  | "not_found"
  | "rate_limited"
  | "limit_reached"
  | "storage_full"
  | "run_active"
  | "not_authorised"
  | "internal";

const PRIVATE_HEADERS = { ...NO_STORE, "X-Robots-Tag": "noindex, nofollow" };

export function studioError(
  status: number,
  code: StudioErrorCode,
  message: string,
  extra: { issues?: string[]; headers?: Record<string, string> } = {},
): Response {
  return Response.json(
    { error: { code, message, ...(extra.issues === undefined ? {} : { issues: extra.issues }) } },
    { status, headers: { ...PRIVATE_HEADERS, ...extra.headers } },
  );
}

export function studioUnavailable(): Response {
  return studioError(404, "not_available", STUDIO_COPY.notAvailable.title);
}

export function studioNotImplemented(part: string): Response {
  return studioError(
    501,
    "not_implemented",
    `Studio is switched on here, but ${part} is not built yet.`,
  );
}

export function plainUnavailable(status: 404 | 501 = 404): Response {
  return new Response(`${STUDIO_COPY.notAvailable.title}\n`, {
    status,
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function guardStudio(env: StudioEnv, feature: StudioFeature = "enabled"): Response | null {
  return isStudioEnabled(env, feature) ? null : studioUnavailable();
}

export interface StudioSession {
  app: AppDatabase;
  session: GuestSession;
  via: "cookie" | "token";
  headers: Record<string, string>;
}

export async function studioSession(
  request: Request,
  deps: Pick<ApiDeps, "app" | "secret" | "production">,
  options: { write: boolean; tokens?: boolean },
): Promise<StudioSession | Response> {
  const bearer = hasBearer(request);
  if (options.write && !bearer && !isSameOrigin(request))
    return studioError(403, "forbidden_origin", "Cross-origin requests cannot change a project.");
  const app = await deps.app();
  if (bearer) {
    if (options.tokens === false)
      return studioError(403, "not_authorised", "This action needs a browser session.");
    const session = await authenticateBearer(app, request);
    return session === null ? unauthorized() : { app, session, via: "token", headers: {} };
  }
  const secret = deps.secret();
  const { session, issued } = await resolveGuest(app, readCookie(request, SESSION_COOKIE), secret);
  return {
    app,
    session,
    via: "cookie",
    headers: issued
      ? { "Set-Cookie": serializeSessionCookie(signSession(session, secret), deps.production) }
      : {},
  };
}

export function requestOrigin(request: Request): string {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (host !== undefined && host !== "") return `${proto === "http" ? "http" : "https"}://${host}`;
  return new URL(request.url).origin;
}
