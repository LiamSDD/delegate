import { createDbProjectDataStore } from "@delegate/db/studio-data";
import { DATA_ENV, type IntegrationKind } from "@delegate/studio";

import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";

export function secretContext(projectId: string, name: string): string {
  return `studio-project-secret:${projectId}:${name}`;
}

export function secretHint(value: string): string {
  return value.length >= 12 ? `••••${value.slice(-4)}` : "••••";
}

export function sealSecrets(
  box: SecretBox,
  projectId: string,
  values: Readonly<Record<string, string>>,
  integration: IntegrationKind | null,
): { name: string; ciphertext: string; hint: string; integration: IntegrationKind | null }[] {
  return Object.entries(values).map(([name, value]) => ({
    name,
    ciphertext: box.seal(value, secretContext(projectId, name)),
    hint: secretHint(value),
    integration,
  }));
}

export interface ProjectEnvScope {
  app: AppDatabase;
  userId: string;
  box: SecretBox | null;
}

export class ProjectEnvUnavailableError extends Error {
  override readonly name = "ProjectEnvUnavailableError";
}

export async function projectEnv(
  projectId: string,
  scope: ProjectEnvScope,
): Promise<Readonly<Record<string, string>>> {
  const sealed = await createDbProjectDataStore(scope.app.db, {
    userId: scope.userId,
  }).sealedSecrets(projectId);
  if (sealed.length === 0) return {};
  if (scope.box === null)
    throw new ProjectEnvUnavailableError(
      "The project's variables cannot be opened because DELEGATE_ENCRYPTION_KEY is not set.",
    );
  const box = scope.box;
  return Object.fromEntries(
    sealed.map((secret) => [
      secret.name,
      box.open(secret.ciphertext, secretContext(projectId, secret.name)),
    ]),
  );
}

export function dataApiUrl(origin: string, projectId: string): string {
  return `${origin}/api/data/v1/${projectId}`;
}

export const DATA_ENV_NAMES: readonly string[] = [DATA_ENV.url, DATA_ENV.key];
