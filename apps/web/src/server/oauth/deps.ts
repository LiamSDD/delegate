import type { ResolveDns } from "@delegate/runtime/security";
import { createPinnedFetch, systemResolveDns } from "@delegate/runtime/server";

import type { InteropSwitch } from "../agents/api";
import type { ApiDeps } from "../api";
import { apiDeps } from "../deps";
import { createRateLimiter, type RateLimiter } from "../session";

export const OAUTH_REQUESTS_PER_MINUTE = 30;

export interface OAuthDeps {
  api: Pick<ApiDeps, "app" | "secret" | "production">;
  interop: InteropSwitch;
  fetchImpl: typeof fetch;
  resolveDns: ResolveDns;
  limiter: RateLimiter;
  now?: () => Date;
}

const holder = globalThis as typeof globalThis & { __delegateOAuthLimiter?: RateLimiter };

export function oauthDeps(): OAuthDeps {
  holder.__delegateOAuthLimiter ??= createRateLimiter({
    limit: OAUTH_REQUESTS_PER_MINUTE,
    windowMs: 60_000,
  });
  return {
    api: apiDeps(),
    interop: { env: process.env },
    fetchImpl: createPinnedFetch(systemResolveDns),
    resolveDns: systemResolveDns,
    limiter: holder.__delegateOAuthLimiter,
  };
}
