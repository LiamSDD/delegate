import { createHmac, timingSafeEqual } from "node:crypto";

import type { WebhookVerifyScheme } from "@/lib/flows/graph";

export const SIGNATURE_TOLERANCE_SECONDS = 300;

const STANDARD_SECRET_PREFIX = "whsec_";

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

function sameBytes(expected: Buffer, given: Buffer): boolean {
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function hmac(key: Buffer | string, content: string): Buffer {
  return createHmac("sha256", key).update(content, "utf8").digest();
}

function decode(text: string, encoding: "hex" | "base64"): Buffer | null {
  const pattern = encoding === "hex" ? /^[0-9a-f]{64}$/i : /^[A-Za-z0-9+/]{43}=?$/;
  return pattern.test(text) ? Buffer.from(text, encoding) : null;
}

function fresh(timestamp: string, nowSeconds: number): boolean {
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= SIGNATURE_TOLERANCE_SECONDS;
}

function standardKey(secret: string): Buffer {
  return secret.startsWith(STANDARD_SECRET_PREFIX)
    ? Buffer.from(secret.slice(STANDARD_SECRET_PREFIX.length), "base64")
    : Buffer.from(secret, "utf8");
}

function verifyStandard(
  secret: string,
  body: string,
  headers: Headers,
  now: number,
): SignatureCheck {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signature = headers.get("webhook-signature");
  if (id === null || timestamp === null || signature === null)
    return {
      ok: false,
      reason: "The webhook-id, webhook-timestamp and webhook-signature headers are required.",
    };
  if (!fresh(timestamp, now))
    return { ok: false, reason: "The delivery was signed more than 5 minutes from now." };
  const expected = hmac(standardKey(secret), `${id}.${timestamp}.${body}`);
  const matched = signature
    .split(" ")
    .filter((part) => part.startsWith("v1,"))
    .map((part) => decode(part.slice(3), "base64"))
    .some((given) => given !== null && sameBytes(expected, given));
  return matched ? { ok: true } : { ok: false, reason: "The signature does not match." };
}

function verifyGithub(secret: string, body: string, headers: Headers): SignatureCheck {
  const signature = headers.get("x-hub-signature-256");
  if (signature === null)
    return { ok: false, reason: "The X-Hub-Signature-256 header is required." };
  const given = signature.startsWith("sha256=") ? decode(signature.slice(7), "hex") : null;
  return given !== null && sameBytes(hmac(secret, body), given)
    ? { ok: true }
    : { ok: false, reason: "The signature does not match." };
}

function verifyStripe(secret: string, body: string, headers: Headers, now: number): SignatureCheck {
  const header = headers.get("stripe-signature");
  if (header === null) return { ok: false, reason: "The Stripe-Signature header is required." };
  const parts = header.split(",").map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2) ?? "";
  if (!fresh(timestamp, now))
    return { ok: false, reason: "The delivery was signed more than 5 minutes from now." };
  const expected = hmac(secret, `${timestamp}.${body}`);
  const matched = parts
    .filter((part) => part.startsWith("v1="))
    .map((part) => decode(part.slice(3), "hex"))
    .some((given) => given !== null && sameBytes(expected, given));
  return matched ? { ok: true } : { ok: false, reason: "The signature does not match." };
}

export function verifyInboundSignature(input: {
  scheme: WebhookVerifyScheme;
  secret: string | null;
  body: string;
  headers: Headers;
  nowSeconds: number;
}): SignatureCheck {
  if (input.scheme === "none") return { ok: true };
  if (input.secret === null)
    return {
      ok: false,
      reason: "This workflow checks signatures but has no signing secret saved.",
    };
  if (input.scheme === "standard")
    return verifyStandard(input.secret, input.body, input.headers, input.nowSeconds);
  if (input.scheme === "github") return verifyGithub(input.secret, input.body, input.headers);
  return verifyStripe(input.secret, input.body, input.headers, input.nowSeconds);
}
