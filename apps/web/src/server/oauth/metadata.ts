import { OAUTH_SCOPES } from "@delegate/db";

import { isInteropEnabled } from "@/flags";

import type { InteropSwitch } from "../agents/api";
import { siteOrigin } from "../origin";

export { OAUTH_SCOPES };

export const MCP_RESOURCE_PATH = "/api/mcp";
export const A2A_RESOURCE_PATH = "/a2a";
export const ACCESS_TOKEN_TTL_SECONDS = 3_600;
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/api/oauth/token";
export const REGISTER_PATH = "/api/oauth/register";
export const PROTECTED_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";

const METADATA_CACHE_CONTROL = "public, max-age=300";

export function oauthEnabled(interop: InteropSwitch): boolean {
  return isInteropEnabled("mcpOAuth", interop.env, interop.flags);
}

export function mcpResource(origin: string): string {
  return `${origin}${MCP_RESOURCE_PATH}`;
}

export function oauthResources(origin: string): string[] {
  return [mcpResource(origin), `${origin}${A2A_RESOURCE_PATH}`];
}

export function resourceMetadataUrl(origin: string): string {
  return `${origin}${PROTECTED_RESOURCE_METADATA_PATH}`;
}

export function canonicalResource(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.hash !== "" || url.search !== "" || url.username !== "" || url.password !== "")
    return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResource(origin),
    authorization_servers: [origin],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Delegate",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${AUTHORIZE_PATH}`,
    token_endpoint: `${origin}${TOKEN_PATH}`,
    registration_endpoint: `${origin}${REGISTER_PATH}`,
    scopes_supported: [...OAUTH_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

function metadataResponse(body: unknown): Response {
  return Response.json(body, {
    headers: {
      "Cache-Control": METADATA_CACHE_CONTROL,
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function notServed(): Response {
  return Response.json(
    { error: "not_found", error_description: "OAuth is not available on this deployment." },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

export function handleProtectedResourceMetadata(
  request: Request,
  interop: InteropSwitch = { env: process.env },
): Response {
  if (!oauthEnabled(interop)) return notServed();
  return metadataResponse(protectedResourceMetadata(siteOrigin(request)));
}

export function handleAuthorizationServerMetadata(
  request: Request,
  interop: InteropSwitch = { env: process.env },
): Response {
  if (!oauthEnabled(interop)) return notServed();
  return metadataResponse(authorizationServerMetadata(siteOrigin(request)));
}
