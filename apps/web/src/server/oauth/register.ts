import { registerOAuthClient } from "@delegate/db";
import { z } from "zod";

import { RedirectUrisSchema } from "./cimd";
import {
  isJsonRequest,
  NO_STORE,
  oauthBusy,
  oauthError,
  oauthOff,
  parseJson,
  readLimitedText,
} from "./common";
import type { OAuthDeps } from "./deps";

const DEFAULT_CLIENT_NAME = "MCP client";

const RegistrationSchema = z.looseObject({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.unknown(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  application_type: z.string().optional(),
});

export async function handleRegister(request: Request, deps: OAuthDeps): Promise<Response> {
  const off = oauthOff(deps);
  if (off !== null) return off;
  const busy = oauthBusy(request, deps, "register");
  if (busy !== null) return busy;
  if (!isJsonRequest(request))
    return oauthError(400, "invalid_client_metadata", "Send the registration as application/json.");
  const text = await readLimitedText(request);
  const registration = RegistrationSchema.safeParse(text === null ? undefined : parseJson(text));
  if (!registration.success)
    return oauthError(
      400,
      "invalid_client_metadata",
      "The registration is not a JSON object of client metadata.",
    );
  const metadata = registration.data;
  const redirectUris = RedirectUrisSchema.safeParse(metadata.redirect_uris);
  if (!redirectUris.success)
    return oauthError(
      400,
      "invalid_redirect_uri",
      "Give 1 to 10 redirect URIs: https, http on a loopback address, or a private-use scheme.",
    );
  const method = metadata.token_endpoint_auth_method;
  if (method !== undefined && method !== "none")
    return oauthError(
      400,
      "invalid_client_metadata",
      "Delegate registers public clients only (token_endpoint_auth_method none) with PKCE.",
    );
  if (metadata.grant_types?.some((grant) => grant !== "authorization_code") === true)
    return oauthError(
      400,
      "invalid_client_metadata",
      "Only the authorization_code grant is supported.",
    );
  if (metadata.response_types?.some((type) => type !== "code") === true)
    return oauthError(400, "invalid_client_metadata", "Only response_type code is supported.");
  const app = await deps.api.app();
  const client = await registerOAuthClient(app.db, {
    clientName: metadata.client_name ?? DEFAULT_CLIENT_NAME,
    redirectUris: redirectUris.data,
  });
  return Response.json(
    {
      client_id: client.clientId,
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    },
    { status: 201, headers: NO_STORE },
  );
}
