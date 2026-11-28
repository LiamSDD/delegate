import { loadProviderCatalog, type CredentialFieldName } from "./providers/catalog";
import { type ModelRole } from "./events";
import { type ModelPrice } from "./pricing";
import { type EffortLevel } from "./providers/types";

export interface RunByokCredential {
  credentialId: string;
  providerId: string;
  values: Readonly<Partial<Record<CredentialFieldName, string>>>;
  pinnedAddresses?: readonly string[];
  loopback?: boolean;
}

export interface RunByokEntry {
  credentialId: string;
  model: string;
  contextWindow: number;
  supportsTools: boolean;
  price: ModelPrice | null;
  effort?: EffortLevel;
}

export interface RunByokCaps {
  runMicroUsd: number;
  monthRemainingMicroUsd: number;
  unpricedTokens: number;
}

export interface RunByok {
  credentials: readonly RunByokCredential[];
  roles: Readonly<Record<ModelRole, readonly RunByokEntry[]>>;
  fallbackToFree: boolean;
  caps: RunByokCaps;
}

export const DEFAULT_BYOK_CONTEXT_WINDOW = 128_000;

export function hasByokEntries(byok: RunByok | undefined): byok is RunByok {
  return byok !== undefined && Object.values(byok.roles).some((entries) => entries.length > 0);
}

function serviceAccountSecrets(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    const { private_key: key, private_key_id: keyId } = parsed as Record<string, unknown>;
    return [key, keyId].filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

export function byokSecretValues(byok: RunByok | undefined): string[] {
  if (byok === undefined) return [];
  const catalog = loadProviderCatalog();
  return byok.credentials.flatMap((credential) => {
    const provider = catalog.providers.find((entry) => entry.id === credential.providerId);
    const secretFields = new Set(
      (provider?.fields ?? []).filter((field) => field.secret).map((field) => field.name),
    );
    return Object.entries(credential.values).flatMap(([name, value]) => {
      if (typeof value !== "string" || value.length < 4) return [];
      if (name === "serviceAccountJson") return [value, ...serviceAccountSecrets(value)];
      return provider === undefined || secretFields.has(name as CredentialFieldName) ? [value] : [];
    });
  });
}
