import type { ResolveDns } from "@delegate/runtime/security";
import { systemResolveDns } from "@delegate/runtime/server";
import { z } from "zod";

import { assertPublicHost, validateWebhookUrl, WebhookUrlError } from "../webhooks/url";

export const CIMD_MAX_BYTES = 16 * 1024;
export const CIMD_TIMEOUT_MS = 5_000;
export const MAX_REDIRECT_URIS = 10;
export const MAX_REDIRECT_URI_CHARS = 2_048;

export type ClientMetadataProblem =
  | "not_https"
  | "no_path"
  | "private_address"
  | "unreachable"
  | "redirected"
  | "http_error"
  | "too_large"
  | "not_json"
  | "invalid_document"
  | "client_id_mismatch"
  | "unsupported_auth_method";

export class ClientMetadataError extends Error {
  override readonly name = "ClientMetadataError";
  constructor(
    readonly problem: ClientMetadataProblem,
    message: string,
  ) {
    super(message);
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);
const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9+-]*(?:\.[a-z0-9+-]+)+:$/;

export function isAllowedRedirectUri(raw: string): boolean {
  if (raw.length === 0 || raw.length > MAX_REDIRECT_URI_CHARS || !URL.canParse(raw)) return false;
  const url = new URL(raw);
  if (url.hash !== "" || url.username !== "" || url.password !== "") return false;
  if (url.protocol === "https:") return url.hostname !== "";
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  return PRIVATE_USE_SCHEME.test(url.protocol);
}

export const RedirectUrisSchema = z
  .array(z.string().max(MAX_REDIRECT_URI_CHARS))
  .min(1)
  .max(MAX_REDIRECT_URIS)
  .refine((uris) => uris.every(isAllowedRedirectUri), {
    error:
      "Every redirect URI must be https, http on a loopback address, or a private-use scheme such as com.example.app:/callback.",
  });

export const ClientMetadataSchema = z.looseObject({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(120),
  redirect_uris: RedirectUrisSchema,
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  client_uri: z.string().optional(),
  logo_uri: z.string().optional(),
});
export type ClientMetadata = z.infer<typeof ClientMetadataSchema>;

export function isClientMetadataUrl(clientId: string): boolean {
  return clientId.startsWith("https://") && URL.canParse(clientId);
}

function checkedUrl(clientIdUrl: URL): URL {
  if (clientIdUrl.protocol !== "https:")
    throw new ClientMetadataError("not_https", "A client id URL must use https.");
  if (clientIdUrl.pathname === "/" || clientIdUrl.pathname === "")
    throw new ClientMetadataError("no_path", "A client id URL must have a path.");
  try {
    return validateWebhookUrl(clientIdUrl.href);
  } catch (error) {
    if (error instanceof WebhookUrlError)
      throw new ClientMetadataError("private_address", "The client id URL is not a public host.");
    throw error;
  }
}

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > CIMD_MAX_BYTES)
    throw new ClientMetadataError(
      "too_large",
      "The client metadata document is larger than 16 KB.",
    );
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > CIMD_MAX_BYTES)
        throw new ClientMetadataError(
          "too_large",
          "The client metadata document is larger than 16 KB.",
        );
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function fetchClientMetadataDocument(
  clientIdUrl: URL,
  fetchImpl: typeof fetch,
  options: { resolveDns?: ResolveDns; timeoutMs?: number } = {},
): Promise<ClientMetadata> {
  const url = checkedUrl(clientIdUrl);
  try {
    await assertPublicHost(url, options.resolveDns ?? systemResolveDns);
  } catch (error) {
    if (error instanceof WebhookUrlError)
      throw new ClientMetadataError(
        "private_address",
        "The client id URL does not resolve to a public address.",
      );
    throw error;
  }
  let response: Response;
  try {
    response = await fetchImpl(url.href, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? CIMD_TIMEOUT_MS),
    });
  } catch {
    throw new ClientMetadataError(
      "unreachable",
      "The client metadata document could not be fetched.",
    );
  }
  if (response.status >= 300 && response.status < 400)
    throw new ClientMetadataError(
      "redirected",
      "The client metadata document redirects elsewhere.",
    );
  if (!response.ok)
    throw new ClientMetadataError(
      "http_error",
      `The client metadata document answered ${String(response.status)}.`,
    );
  let json: unknown;
  try {
    json = JSON.parse(await readCapped(response));
  } catch (error) {
    if (error instanceof ClientMetadataError) throw error;
    throw new ClientMetadataError("not_json", "The client metadata document is not JSON.");
  }
  const parsed = ClientMetadataSchema.safeParse(json);
  if (!parsed.success)
    throw new ClientMetadataError(
      "invalid_document",
      "The client metadata document needs client_id, client_name and valid redirect_uris.",
    );
  if (parsed.data.client_id !== clientIdUrl.href)
    throw new ClientMetadataError(
      "client_id_mismatch",
      "The client metadata document names a different client_id than its own URL.",
    );
  const method = parsed.data.token_endpoint_auth_method;
  if (method !== undefined && method !== "none")
    throw new ClientMetadataError(
      "unsupported_auth_method",
      "Delegate accepts public clients only (token_endpoint_auth_method none).",
    );
  return parsed.data;
}
