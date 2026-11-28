import modelsConfig from "@config/models.json";
import { healthSince } from "@delegate/db/health";
import { parseModelsConfig, redactSecrets, type Env, type ModelsConfig } from "@delegate/runtime";

import { STATUS_WINDOW_MS, summariseHealth, type StatusLoad } from "@/lib/health/summary";

import { getAppDatabase, type AppDatabase } from "../db";

export const STATUS_TTL_MS = 60_000;

export interface StatusLoaderOptions {
  app: () => Promise<AppDatabase>;
  env?: Env;
  config?: ModelsConfig;
  now?: () => number;
  ttlMs?: number;
}

export function createStatusLoader(options: StatusLoaderOptions): () => Promise<StatusLoad> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? STATUS_TTL_MS;
  let config: ModelsConfig | undefined = options.config;
  let cached: { at: number; value: Promise<StatusLoad> } | undefined;

  const configOf = () => (config ??= parseModelsConfig(modelsConfig));

  const read = async (at: number): Promise<StatusLoad> => {
    if ((env.DATABASE_URL ?? "").trim() === "")
      return { state: "ready", summary: summariseHealth([], configOf(), at) };
    try {
      const app = await options.app();
      const rows = await healthSince(app.db, new Date(at - STATUS_WINDOW_MS));
      return { state: "ready", summary: summariseHealth(rows, configOf(), at) };
    } catch (error: unknown) {
      console.warn(
        "model status unavailable",
        redactSecrets(error instanceof Error ? error.message : "unknown error").slice(0, 200),
      );
      return { state: "unavailable" };
    }
  };

  return async () => {
    const at = now();
    if (cached === undefined || at - cached.at >= ttlMs) cached = { at, value: read(at) };
    const value = await cached.value;
    if (value.state === "unavailable") cached = undefined;
    return value;
  };
}

export const loadPublicStatus = createStatusLoader({ app: getAppDatabase });
