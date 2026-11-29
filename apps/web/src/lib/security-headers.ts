import { createHash, randomBytes } from "node:crypto";

import { STACKBLITZ_RUN_URL } from "@delegate/studio";

import { HEAD_INIT_SCRIPTS } from "./head-scripts";

export const CSP_HEADER = "Content-Security-Policy";
export const NONCE_REQUEST_HEADER = "x-nonce";

export function inlineScriptHash(source: string): string {
  return `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;
}

export const INLINE_SCRIPT_HASHES: readonly string[] = [
  ...new Set(Object.values(HEAD_INIT_SCRIPTS).map(inlineScriptHash)),
];

const NONCE_PATTERN = /^[A-Za-z0-9+/]+=*$/;

export function createNonce(): string {
  return randomBytes(16).toString("base64");
}

export const EMBED_REQUEST_HEADER = "x-delegate-embed";

export interface CspOptions {
  nonce: string;
  isDev: boolean;
  frameable?: boolean;
  handOff?: boolean;
}

export const HAND_OFF_FORM_ACTION = STACKBLITZ_RUN_URL;
const HAND_OFF_PATH = /^\/studio\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isHandOffPath(pathname: string): boolean {
  return HAND_OFF_PATH.test(pathname);
}

export function buildContentSecurityPolicy({
  nonce,
  isDev,
  frameable = false,
  handOff = false,
}: CspOptions): string {
  if (!NONCE_PATTERN.test(nonce)) throw new Error("CSP nonce must be base64");
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, ...INLINE_SCRIPT_HASHES, "'strict-dynamic'"];
  if (isDev) scriptSrc.push("'unsafe-eval'");
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'self'",
    frameable ? "frame-ancestors *" : "frame-ancestors 'none'",
    "base-uri 'self'",
    handOff ? `form-action 'self' ${HAND_OFF_FORM_ACTION}` : "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}
