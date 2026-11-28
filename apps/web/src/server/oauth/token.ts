import { createHash, timingSafeEqual } from "node:crypto";

import { consumeOAuthCode, issueOAuthAccessToken } from "@delegate/db";

import { NO_STORE, oauthBusy, oauthError, oauthOff, readLimitedText } from "./common";
import type { OAuthDeps } from "./deps";
import { ACCESS_TOKEN_TTL_SECONDS, canonicalResource } from "./metadata";

const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

function challengeMatches(verifier: string, challenge: string): boolean {
  const computed = Buffer.from(createHash("sha256").update(verifier, "ascii").digest("base64url"));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

const INVALID_GRANT =
  "The code is unknown, expired, already used, or was issued for another client, redirect or verifier.";

export async function handleToken(request: Request, deps: OAuthDeps): Promise<Response> {
  const off = oauthOff(deps);
  if (off !== null) return off;
  const busy = oauthBusy(request, deps, "token");
  if (busy !== null) return busy;
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded"))
    return oauthError(
      400,
      "invalid_request",
      "Send the token request as application/x-www-form-urlencoded.",
    );
  const text = await readLimitedText(request);
  if (text === null) return oauthError(400, "invalid_request", "The request body is too large.");
  const form = new URLSearchParams(text);
  if (form.get("grant_type") !== "authorization_code")
    return oauthError(
      400,
      "unsupported_grant_type",
      "Only the authorization_code grant is supported.",
    );
  const code = form.get("code");
  const redirectUri = form.get("redirect_uri");
  const clientId = form.get("client_id");
  const verifier = form.get("code_verifier");
  if (code === null || redirectUri === null || clientId === null || verifier === null)
    return oauthError(
      400,
      "invalid_request",
      "code, redirect_uri, client_id and code_verifier are required.",
    );
  if (!CODE_VERIFIER_PATTERN.test(verifier))
    return oauthError(
      400,
      "invalid_request",
      "The code_verifier is not 43 to 128 unreserved characters.",
    );
  const app = await deps.api.app();
  const consumed = await consumeOAuthCode(app.db, code);
  const matches =
    consumed?.clientId === clientId &&
    consumed.redirectUri === redirectUri &&
    challengeMatches(verifier, consumed.codeChallenge);
  if (consumed === null || !matches) return oauthError(400, "invalid_grant", INVALID_GRANT);
  const resource = form.get("resource");
  if (resource !== null && canonicalResource(resource) !== consumed.resource)
    return oauthError(
      400,
      "invalid_target",
      "The resource differs from the one that was authorized.",
    );
  const now = deps.now?.() ?? new Date();
  const issued = await issueOAuthAccessToken(app.db, consumed, {
    expiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
  });
  return Response.json(
    {
      access_token: issued.token,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: consumed.scopes.join(" "),
    },
    { headers: NO_STORE },
  );
}
