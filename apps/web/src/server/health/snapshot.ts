import { healthSince } from "@delegate/db/health";
import {
  HEALTH_DEMOTE_WINDOW_MS,
  redactSecrets,
  snapshotFromRows,
  type Env,
  type HealthSnapshot,
} from "@delegate/runtime";

import { isHealthEnabled } from "@/flags";

import type { AppDatabase } from "../db";

export const HEALTH_SNAPSHOT_TTL_MS = 60_000;

export interface HealthSnapshotLoaderOptions {
  app: () => Promise<AppDatabase>;
  env?: Env;
  now?: () => number;
  ttlMs?: number;
}

export function createHealthSnapshotLoader(
  options: HealthSnapshotLoaderOptions,
): () => Promise<HealthSnapshot | undefined> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? HEALTH_SNAPSHOT_TTL_MS;
  let cached: { at: number; value: Promise<HealthSnapshot | undefined> } | undefined;

  const read = async (at: number): Promise<HealthSnapshot | undefined> => {
    try {
      const app = await options.app();
      const rows = await healthSince(app.db, new Date(at - HEALTH_DEMOTE_WINDOW_MS));
      return rows.length === 0 ? undefined : snapshotFromRows(rows, at);
    } catch (error: unknown) {
      console.warn(
        "model health snapshot unavailable",
        redactSecrets(error instanceof Error ? error.message : "unknown error").slice(0, 200),
      );
      return undefined;
    }
  };

  return () => {
    if (!isHealthEnabled(env, "probes") || (env.DATABASE_URL ?? "").trim() === "")
      return Promise.resolve(undefined);
    const at = now();
    if (cached === undefined || at - cached.at >= ttlMs) cached = { at, value: read(at) };
    return cached.value;
  };
}
