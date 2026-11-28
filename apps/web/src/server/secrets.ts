import { createSecretBox, type SecretBox, SecretStoreError } from "@delegate/runtime/server";
import { z } from "zod";

const KEY_PATTERN = /^[0-9a-fA-F]{64}$/;

export const ENCRYPTION_KEY_MISSING_MESSAGE =
  "Connector secrets cannot be stored because DELEGATE_ENCRYPTION_KEY is not set (generate one with `openssl rand -hex 32`). Connectors without a secret still work.";

export const MODEL_KEYS_ENCRYPTION_MISSING_MESSAGE =
  "Model keys cannot be saved because DELEGATE_ENCRYPTION_KEY is not set (generate one with `openssl rand -hex 32`). The free models still work.";

const envSchema = z.object({ DELEGATE_ENCRYPTION_KEY: z.string().optional() });

export function encryptionKeyFrom(env: Record<string, string | undefined>): Buffer | null {
  const raw = envSchema.parse(env).DELEGATE_ENCRYPTION_KEY?.trim() ?? "";
  if (raw === "") return null;
  if (!KEY_PATTERN.test(raw))
    throw new SecretStoreError(
      "DELEGATE_ENCRYPTION_KEY must be 64 hex characters (32 bytes); generate it with `openssl rand -hex 32`.",
    );
  return Buffer.from(raw, "hex");
}

export function secretBoxFromEnv(env: Record<string, string | undefined>): SecretBox | null {
  const key = encryptionKeyFrom(env);
  return key === null ? null : createSecretBox(key);
}

export { createSecretBox, SecretStoreError, type SecretBox } from "@delegate/runtime/server";
