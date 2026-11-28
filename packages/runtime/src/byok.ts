import { type CredentialFieldName } from "./providers/catalog";
import { type ModelRole } from "./events";
import { type ModelPrice } from "./pricing";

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

export function byokSecretValues(byok: RunByok | undefined): string[] {
  if (byok === undefined) return [];
  return byok.credentials.flatMap((credential) =>
    Object.values(credential.values).filter(
      (value): value is string => typeof value === "string" && value.length >= 4,
    ),
  );
}
