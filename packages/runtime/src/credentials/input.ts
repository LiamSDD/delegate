import {
  type CatalogProvider,
  type CredentialFieldName,
  loadProviderCatalog,
} from "../providers/catalog";

export interface KeyHint {
  severity: "info" | "warn";
  message: string;
}

const ENV_ASSIGNMENT = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*/;
const BEARER_PREFIX = /^bearer\s+/i;
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const LINE_BREAK = /\s*[\r\n]+\s*/g;

function unquote(value: string): string {
  const first = value.at(0);
  if (value.length >= 2 && (first === '"' || first === "'") && value.at(-1) === first)
    return value.slice(1, -1);
  return value;
}

export function normaliseSecretInput(raw: string): string {
  let value = raw.replace(ZERO_WIDTH, "").trim().replace(ENV_ASSIGNMENT, "");
  value = unquote(value.trim()).trim();
  return value.replace(BEARER_PREFIX, "").trim().replace(LINE_BREAK, "");
}

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

function matches(pattern: string, key: string): boolean {
  return new RegExp(pattern).test(key);
}

export function keyHintsFor(provider: CatalogProvider, key: string): KeyHint[] {
  const own = provider.keyHints
    .filter((hint) => matches(hint.pattern, key))
    .map((hint) => ({ severity: hint.severity, message: sentence(hint.meaning) }));
  if (own.length > 0) return own;
  const foreign = loadProviderCatalog().providers.some(
    (other) =>
      other.id !== provider.id &&
      other.keyHints.some((hint) => hint.severity === "info" && matches(hint.pattern, key)),
  );
  return foreign
    ? [
        {
          severity: "warn",
          message: `This looks like a key from another provider, not ${provider.name}.`,
        },
      ]
    : [];
}

export function keyTail(key: string): string {
  return key.slice(-4);
}

function serviceAccountKeyId(json: string): string {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== "object" || parsed === null) return "";
    const id = (parsed as Record<string, unknown>).private_key_id;
    return typeof id === "string" ? id.trim() : "";
  } catch {
    return "";
  }
}

export function secretTail(field: CredentialFieldName, value: string): string {
  return keyTail(field === "serviceAccountJson" ? serviceAccountKeyId(value) : value.trim());
}
