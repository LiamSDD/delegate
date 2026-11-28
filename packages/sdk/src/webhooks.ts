import {
  STANDARD_WEBHOOK_HEADERS,
  STANDARD_WEBHOOK_SECRET_PREFIX,
  STANDARD_WEBHOOK_SIGNATURE_VERSION,
  type UnknownWebhookEvent,
  UnknownWebhookEventSchema,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_HEADERS,
  WEBHOOK_SIGNATURE_VERSION,
  WEBHOOK_TEST_EVENT_TYPE,
  WEBHOOK_TOLERANCE_SECONDS,
  type WebhookEvent,
  WebhookEventSchema,
} from "./contract/webhooks";

export type WebhookVerificationFailure =
  | "missing_headers"
  | "malformed_timestamp"
  | "malformed_signature"
  | "timestamp_out_of_tolerance"
  | "signature_mismatch"
  | "malformed_body";

export class WebhookVerificationError extends Error {
  override readonly name = "WebhookVerificationError";
  constructor(
    readonly reason: WebhookVerificationFailure,
    message: string,
  ) {
    super(message);
  }
}

const TIMESTAMP_PATTERN = /^[0-9]{1,12}$/;
const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/;
const STANDARD_SIGNATURE_PATTERN = /^[A-Za-z0-9+/]{43}=$/;
const KNOWN_TYPES: ReadonlySet<string> = new Set([...WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT_TYPE]);
const encoder = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;

function toBytes(text: string): Bytes {
  return new Uint8Array(encoder.encode(text));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Bytes {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1)
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

function prefixed(prefix: string, body: Uint8Array): Bytes {
  const head = encoder.encode(prefix);
  const content = new Uint8Array(head.byteLength + body.byteLength);
  content.set(head, 0);
  content.set(body, head.byteLength);
  return content;
}

function signedContent(timestamp: string, body: Uint8Array): Bytes {
  return prefixed(`${timestamp}.`, body);
}

function importHmac(raw: Bytes, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return importHmac(toBytes(secret), usage);
}

function standardKeyBytes(secret: string): Bytes {
  return secret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)
    ? fromBase64(secret.slice(STANDARD_WEBHOOK_SECRET_PREFIX.length))
    : toBytes(secret);
}

export function standardWebhookSecret(secret: string): string {
  if (secret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)) return secret;
  return `${STANDARD_WEBHOOK_SECRET_PREFIX}${toBase64(toBytes(secret))}`;
}

export async function standardWebhookSignature(
  secret: string,
  id: string,
  timestamp: number,
  body: string,
): Promise<string> {
  if (!Number.isInteger(timestamp) || timestamp < 0)
    throw new TypeError("The webhook timestamp must be whole seconds since the Unix epoch.");
  const mac = await crypto.subtle.sign(
    "HMAC",
    await importHmac(standardKeyBytes(secret), "sign"),
    prefixed(`${id}.${timestamp}.`, encoder.encode(body)),
  );
  return `${STANDARD_WEBHOOK_SIGNATURE_VERSION},${toBase64(new Uint8Array(mac))}`;
}

export async function signWebhookPayload(
  secret: string,
  timestampSeconds: number,
  body: string,
): Promise<string> {
  if (!Number.isInteger(timestampSeconds) || timestampSeconds < 0)
    throw new TypeError("The webhook timestamp must be whole seconds since the Unix epoch.");
  const mac = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret, "sign"),
    signedContent(String(timestampSeconds), encoder.encode(body)),
  );
  return `${WEBHOOK_SIGNATURE_VERSION}=${toHex(new Uint8Array(mac))}`;
}

export type WebhookHeaders = Headers | Record<string, string | readonly string[] | undefined>;

function header(headers: WebhookHeaders, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name);
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    if (value === undefined) return null;
    return typeof value === "string" ? value : value.join(",");
  }
  return null;
}

export interface VerifyWebhookInput {
  payload: string | Uint8Array | ArrayBuffer;
  headers: WebhookHeaders;
  secret: string | readonly string[];
  toleranceSeconds?: number;
  now?: () => number;
}

function candidateSignatures(value: string): Bytes[] {
  const prefix = `${WEBHOOK_SIGNATURE_VERSION}=`;
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix))
    .map((part) => part.slice(prefix.length))
    .filter((hex) => SIGNATURE_PATTERN.test(hex))
    .map(fromHex);
}

function standardCandidates(value: string): Bytes[] {
  const prefix = `${STANDARD_WEBHOOK_SIGNATURE_VERSION},`;
  return value
    .split(" ")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix))
    .map((part) => part.slice(prefix.length))
    .filter((encoded) => STANDARD_SIGNATURE_PATTERN.test(encoded))
    .map(fromBase64);
}

interface SignedDelivery {
  timestamp: string;
  candidates: (value: string) => Bytes[];
  signature: string;
  scheme: string;
  content: (body: Uint8Array) => Bytes;
  key: (secret: string) => Bytes;
}

function signedDelivery(headers: WebhookHeaders): SignedDelivery {
  const timestamp = header(headers, WEBHOOK_HEADERS.timestamp);
  const signature = header(headers, WEBHOOK_HEADERS.signature);
  if (timestamp !== null && signature !== null)
    return {
      timestamp,
      signature,
      candidates: candidateSignatures,
      scheme: `${WEBHOOK_SIGNATURE_VERSION}= value of 64 hex characters`,
      content: (body) => signedContent(timestamp, body),
      key: toBytes,
    };
  const id = header(headers, STANDARD_WEBHOOK_HEADERS.id);
  const standardTimestamp = header(headers, STANDARD_WEBHOOK_HEADERS.timestamp);
  const standardSignature = header(headers, STANDARD_WEBHOOK_HEADERS.signature);
  if (id !== null && standardTimestamp !== null && standardSignature !== null)
    return {
      timestamp: standardTimestamp,
      signature: standardSignature,
      candidates: standardCandidates,
      scheme: `${STANDARD_WEBHOOK_SIGNATURE_VERSION}, value of a base64 HMAC-SHA256`,
      content: (body) => prefixed(`${id}.${standardTimestamp}.`, body),
      key: standardKeyBytes,
    };
  throw new WebhookVerificationError(
    "missing_headers",
    `The ${WEBHOOK_HEADERS.timestamp} and ${WEBHOOK_HEADERS.signature} headers, or the ${STANDARD_WEBHOOK_HEADERS.id}, ${STANDARD_WEBHOOK_HEADERS.timestamp} and ${STANDARD_WEBHOOK_HEADERS.signature} headers, are required.`,
  );
}

export async function verifyWebhook(
  input: VerifyWebhookInput,
): Promise<WebhookEvent | UnknownWebhookEvent> {
  const delivery = signedDelivery(input.headers);
  const { timestamp } = delivery;
  if (!TIMESTAMP_PATTERN.test(timestamp))
    throw new WebhookVerificationError(
      "malformed_timestamp",
      "The timestamp header is not whole seconds since the Unix epoch.",
    );
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor((input.now?.() ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > tolerance)
    throw new WebhookVerificationError(
      "timestamp_out_of_tolerance",
      `The delivery was signed more than ${tolerance} seconds from now, so it may be a replay.`,
    );
  const candidates = delivery.candidates(delivery.signature);
  if (candidates.length === 0)
    throw new WebhookVerificationError(
      "malformed_signature",
      `The signature header carries no ${delivery.scheme}.`,
    );
  const body =
    typeof input.payload === "string"
      ? encoder.encode(input.payload)
      : input.payload instanceof Uint8Array
        ? input.payload
        : new Uint8Array(input.payload);
  const content = delivery.content(body);
  const secrets = typeof input.secret === "string" ? [input.secret] : input.secret;
  let matched = false;
  for (const secret of secrets) {
    const key = await importHmac(delivery.key(secret), "verify");
    for (const candidate of candidates)
      if (await crypto.subtle.verify("HMAC", key, candidate, content)) matched = true;
  }
  if (!matched)
    throw new WebhookVerificationError(
      "signature_mismatch",
      "No signature matches this body, timestamp and secret.",
    );
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new WebhookVerificationError("malformed_body", "The signed body is not JSON.");
  }
  const envelope = UnknownWebhookEventSchema.safeParse(json);
  if (!envelope.success)
    throw new WebhookVerificationError(
      "malformed_body",
      "The signed body is not a Delegate webhook event.",
    );
  if (!KNOWN_TYPES.has(envelope.data.type)) return envelope.data;
  const known = WebhookEventSchema.safeParse(json);
  if (!known.success)
    throw new WebhookVerificationError(
      "malformed_body",
      `The signed body does not match the ${envelope.data.type} event.`,
    );
  return known.data;
}

export function isKnownWebhookEvent(
  event: WebhookEvent | UnknownWebhookEvent,
): event is WebhookEvent {
  return KNOWN_TYPES.has(event.type);
}
