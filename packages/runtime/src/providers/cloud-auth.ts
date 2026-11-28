import { createHash, createHmac, createSign } from "node:crypto";

import { z } from "zod";

import { redactSecrets } from "../redact";
import { bearerAuth, ProviderAuthError, type ProviderAuth } from "./auth";

export const VERTEX_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_LIFETIME_SECONDS = 3600;
const REFRESH_MARGIN_MS = 5 * 60_000;

const ServiceAccountSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().includes("PRIVATE KEY"),
});

const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

const base64url = (input: string | Buffer): string => Buffer.from(input).toString("base64url");

export function vertexOAuth(options: {
  serviceAccountJson?: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): ProviderAuth {
  if (options.accessToken !== undefined && options.accessToken !== "")
    return bearerAuth(options.accessToken);
  if (options.serviceAccountJson === undefined || options.serviceAccountJson === "")
    throw new ProviderAuthError(400, "Vertex AI needs a service account JSON or an access token");
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(options.serviceAccountJson);
  } catch {
    throw new ProviderAuthError(400, "The service account JSON is not valid JSON");
  }
  const account = ServiceAccountSchema.safeParse(parsedJson);
  if (!account.success)
    throw new ProviderAuthError(400, "The service account JSON has no client_email or private_key");
  const { client_email: issuer, private_key: privateKey } = account.data;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  let cached: { token: string; refreshAt: number } | undefined;

  async function exchange(): Promise<{ token: string; refreshAt: number }> {
    const issuedAt = Math.floor(now().getTime() / 1000);
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = base64url(
      JSON.stringify({
        iss: issuer,
        scope: VERTEX_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat: issuedAt,
        exp: issuedAt + TOKEN_LIFETIME_SECONDS,
      }),
    );
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claims}`);
    const assertion = `${header}.${claims}.${base64url(signer.sign(privateKey))}`;
    const response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
      redirect: "error",
    });
    const text = await response.text();
    if (!response.ok)
      throw new ProviderAuthError(
        response.status,
        `Google refused the service account: ${redactSecrets(text.slice(0, 300), [assertion])}`,
      );
    const parsed = TokenResponseSchema.safeParse(JSON.parse(text) as unknown);
    if (!parsed.success) throw new ProviderAuthError(502, "Google returned no access token");
    return {
      token: parsed.data.access_token,
      refreshAt: now().getTime() + parsed.data.expires_in * 1000 - REFRESH_MARGIN_MS,
    };
  }

  return {
    async headers() {
      if (cached === undefined || now().getTime() >= cached.refreshAt) cached = await exchange();
      return { authorization: `Bearer ${cached.token}` };
    },
  };
}

const sha256Hex = (input: string): string => createHash("sha256").update(input).digest("hex");
const hmac = (key: string | Buffer, input: string): Buffer =>
  createHmac("sha256", key).update(input).digest();

const encodeRfc3986 = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function amzDate(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

export function signV4(input: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  service: string;
  now: Date;
  signPayloadHeader: boolean;
}): Record<string, string> {
  const url = new URL(input.url);
  const date = amzDate(input.now);
  const day = date.slice(0, 8);
  const payloadHash = sha256Hex(input.body);
  const added: Record<string, string> = { "x-amz-date": date };
  if (input.signPayloadHeader) added["x-amz-content-sha256"] = payloadHash;
  if (input.sessionToken !== undefined && input.sessionToken !== "")
    added["x-amz-security-token"] = input.sessionToken;
  const all: Record<string, string> = { host: url.host };
  for (const [name, value] of Object.entries({ ...input.headers, ...added }))
    all[name.toLowerCase()] = value.trim().replace(/\s+/g, " ");
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((name) => `${name}:${all[name] ?? ""}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalPath =
    url.pathname
      .split("/")
      .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
      .join("/") || "/";
  const canonicalQuery = [...url.searchParams.entries()]
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPath,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", date, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  return {
    ...added,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function bedrockSigV4(options: {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  service?: "bedrock";
  now?: () => Date;
}): ProviderAuth {
  const now = options.now ?? (() => new Date());
  return {
    headers(request) {
      return Promise.resolve(
        signV4({
          method: request.method,
          url: request.url,
          headers: { "content-type": "application/json" },
          body: request.body,
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
          ...(options.sessionToken === undefined ? {} : { sessionToken: options.sessionToken }),
          region: options.region,
          service: options.service ?? "bedrock",
          now: now(),
          signPayloadHeader: true,
        }),
      );
    },
  };
}
