import { z } from "zod";

import { clientIp } from "../api";
import type { OAuthDeps } from "./deps";
import { oauthEnabled } from "./metadata";

export const OAUTH_BUSY_MESSAGE = "Busy right now, try again in a minute.";
export const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" } as const;
const MAX_BODY_BYTES = 16 * 1024;

export function oauthError(status: number, error: string, description: string): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

export function oauthOff(deps: OAuthDeps): Response | null {
  if (oauthEnabled(deps.interop)) return null;
  return oauthError(404, "not_found", "OAuth is not available on this deployment.");
}

export function oauthBusy(request: Request, deps: OAuthDeps, endpoint: string): Response | null {
  const quota = deps.limiter.take(`${endpoint}:${clientIp(request)}`);
  if (quota.ok) return null;
  return Response.json(
    { error: "temporarily_unavailable", error_description: OAUTH_BUSY_MESSAGE },
    {
      status: 429,
      headers: {
        ...NO_STORE,
        "Retry-After": String(Math.max(1, Math.ceil(quota.retryAfterMs / 1000))),
      },
    },
  );
}

export async function readLimitedText(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES ? null : text;
}

export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export const OptionalParam = z.string().max(2_048).optional();
