import { createHash, randomBytes } from "node:crypto";

import { DATA_KEY_PREFIX } from "@delegate/studio";

const KEY_PATTERN = /^dpd_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{32}$/;

export function newDataKey(): { key: string; prefix: string; keyHash: string } {
  const prefix = `${DATA_KEY_PREFIX}${randomBytes(6).toString("base64url")}`;
  const key = `${prefix}_${randomBytes(24).toString("base64url")}`;
  return { key, prefix, keyHash: dataKeyHash(key) };
}

export function dataKeyHash(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function dataKeyLookup(key: string): { prefix: string; keyHash: string } | null {
  if (!KEY_PATTERN.test(key)) return null;
  return { prefix: key.slice(0, DATA_KEY_PREFIX.length + 8), keyHash: dataKeyHash(key) };
}

export function bearerKey(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? "";
}
