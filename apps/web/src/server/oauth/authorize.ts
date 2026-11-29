import { createOAuthCode, findOAuthClient, mintOAuthCode, OAUTH_CODE_TTL_MS } from "@delegate/db";
import { z } from "zod";

import { isSameOrigin } from "../api";
import { ensuredSession } from "../connections-api";
import { siteOrigin } from "../origin";
import { ClientMetadataError, fetchClientMetadataDocument, isClientMetadataUrl } from "./cimd";
import { NO_STORE, oauthBusy, oauthOff, OptionalParam, parseJson, readLimitedText } from "./common";
import type { OAuthDeps } from "./deps";
import { canonicalResource, mcpResource, OAUTH_SCOPES, oauthResources } from "./metadata";
import { isListedRedirectUri } from "./redirect";

const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface OAuthClientView {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  kind: "document" | "registered";
  host: string | null;
}

export interface AuthorizationRequest {
  client: OAuthClientView;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  resource: string;
  scopes: string[];
}

export type AuthorizationCheck =
  | { kind: "valid"; request: AuthorizationRequest }
  | { kind: "refused"; error: "invalid_client" | "invalid_request"; message: string }
  | { kind: "redirect"; error: string; message: string; redirectTo: string };

export const AuthorizeParamsSchema = z.object({
  response_type: OptionalParam,
  client_id: OptionalParam,
  redirect_uri: OptionalParam,
  code_challenge: OptionalParam,
  code_challenge_method: OptionalParam,
  scope: OptionalParam,
  state: z.string().max(1_024).optional(),
  resource: OptionalParam,
});
export type AuthorizeParams = z.infer<typeof AuthorizeParamsSchema>;

async function resolveClient(clientId: string, deps: OAuthDeps): Promise<OAuthClientView | string> {
  if (isClientMetadataUrl(clientId)) {
    const url = new URL(clientId);
    if (url.href !== clientId) return "The client id URL is not in its canonical form.";
    try {
      const document = await fetchClientMetadataDocument(url, deps.fetchImpl, {
        resolveDns: deps.resolveDns,
      });
      return {
        clientId,
        clientName: document.client_name,
        redirectUris: document.redirect_uris,
        kind: "document",
        host: url.host,
      };
    } catch (error) {
      if (error instanceof ClientMetadataError) return error.message;
      throw error;
    }
  }
  const app = await deps.api.app();
  const registered = await findOAuthClient(app.db, clientId);
  if (registered === null) return "This client is not known to Delegate.";
  return {
    clientId,
    clientName: registered.clientName,
    redirectUris: registered.redirectUris,
    kind: "registered",
    host: null,
  };
}

function redirectWith(
  redirectUri: string,
  origin: string,
  state: string | null,
  values: Record<string, string>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", origin);
  return url.href;
}

function requestedScopes(raw: string | undefined): string[] | null {
  const asked = (raw ?? "").split(/\s+/).filter((scope) => scope !== "");
  if (asked.length === 0) return [...OAUTH_SCOPES];
  const known: readonly string[] = OAUTH_SCOPES;
  if (asked.some((scope) => !known.includes(scope))) return null;
  return OAUTH_SCOPES.filter((scope) => asked.includes(scope));
}

export async function checkAuthorizationRequest(
  raw: unknown,
  origin: string,
  deps: OAuthDeps,
): Promise<AuthorizationCheck> {
  const parsed = AuthorizeParamsSchema.safeParse(raw);
  if (!parsed.success)
    return { kind: "refused", error: "invalid_request", message: "The request is malformed." };
  const params = parsed.data;
  if (params.client_id === undefined || params.client_id === "")
    return { kind: "refused", error: "invalid_request", message: "client_id is required." };
  const client = await resolveClient(params.client_id, deps);
  if (typeof client === "string")
    return { kind: "refused", error: "invalid_client", message: client };
  const redirectUri = params.redirect_uri;
  if (redirectUri === undefined || !isListedRedirectUri(client.redirectUris, redirectUri))
    return {
      kind: "refused",
      error: "invalid_request",
      message: "The redirect_uri is not one this client lists, character for character.",
    };
  const state = params.state ?? null;
  const fail = (error: string, message: string): AuthorizationCheck => ({
    kind: "redirect",
    error,
    message,
    redirectTo: redirectWith(redirectUri, origin, state, { error, error_description: message }),
  });
  if (params.response_type !== "code")
    return fail("unsupported_response_type", "Only response_type=code is supported.");
  if (
    params.code_challenge_method !== "S256" ||
    params.code_challenge === undefined ||
    !CODE_CHALLENGE_PATTERN.test(params.code_challenge)
  )
    return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  const resource = canonicalResource(params.resource ?? mcpResource(origin));
  if (resource === null || !oauthResources(origin).includes(resource))
    return fail("invalid_target", "The resource is not served by this authorization server.");
  const scopes = requestedScopes(params.scope);
  if (scopes === null) return fail("invalid_scope", "Only missions:run and agents:run exist.");
  return {
    kind: "valid",
    request: {
      client,
      redirectUri,
      state,
      codeChallenge: params.code_challenge,
      resource,
      scopes,
    },
  };
}

const DecisionSchema = z.object({ decision: z.enum(["approve", "deny"]) });

function refusal(status: number, error: string, message: string): Response {
  return Response.json({ error, message }, { status, headers: NO_STORE });
}

function isRowLevelRefusal(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if ((current as Error & { code?: unknown }).code === "42501") return true;
    current = current.cause;
  }
  return false;
}

export async function handleAuthorizeDecision(
  request: Request,
  deps: OAuthDeps,
): Promise<Response> {
  const off = oauthOff(deps);
  if (off !== null) return off;
  if (!isSameOrigin(request))
    return refusal(403, "forbidden", "Decisions can only be made on Delegate's own page.");
  const busy = oauthBusy(request, deps, "authorize");
  if (busy !== null) return busy;
  const text = await readLimitedText(request);
  const body = text === null ? undefined : parseJson(text);
  const decision = DecisionSchema.safeParse(body);
  if (!decision.success)
    return refusal(400, "invalid_request", "Send the authorization request with a decision.");
  const origin = siteOrigin(request);
  const check = await checkAuthorizationRequest(body, origin, deps);
  if (check.kind === "refused") return refusal(400, check.error, check.message);
  if (check.kind === "redirect")
    return Response.json({ redirectTo: check.redirectTo }, { headers: NO_STORE });
  const authorization = check.request;
  if (decision.data.decision === "deny")
    return Response.json(
      {
        redirectTo: redirectWith(authorization.redirectUri, origin, authorization.state, {
          error: "access_denied",
          error_description: "The request was declined.",
        }),
      },
      { headers: NO_STORE },
    );
  const opened = await ensuredSession(request, deps);
  if (opened instanceof Response) return opened;
  const { app, session, headers } = opened;
  const code = mintOAuthCode();
  const now = deps.now?.() ?? new Date();
  try {
    await createOAuthCode(app.db, session, {
      code,
      clientId: authorization.client.clientId,
      clientName: authorization.client.clientName,
      redirectUri: authorization.redirectUri,
      resource: authorization.resource,
      scopes: authorization.scopes,
      codeChallenge: authorization.codeChallenge,
      expiresAt: new Date(now.getTime() + OAUTH_CODE_TTL_MS),
    });
  } catch (error) {
    if (isRowLevelRefusal(error))
      return refusal(403, "forbidden", "Only workspace owners and admins can connect apps.");
    throw error;
  }
  return Response.json(
    {
      redirectTo: redirectWith(authorization.redirectUri, origin, authorization.state, {
        code: code.code,
      }),
    },
    { headers: { ...NO_STORE, ...headers } },
  );
}
