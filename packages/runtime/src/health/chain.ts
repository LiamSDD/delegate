import { dailyAllowanceLeft, takeDailyAllowance } from "../daily-allowance";
import {
  isProviderAvailable,
  type ChainEntry,
  type Env,
  type ModelsConfig,
  type ProviderConfig,
} from "../models";
import { type ModelProvider } from "../providers/types";
import { probeEntry, type ProbeKind, type ProbeResult } from "./probe";

export const FREE_PROBE_LIMITS = {
  maxEntries: 24,
  concurrency: 2,
  keylessEveryMs: 60 * 60_000,
  dailyShare: 0.1,
} as const;

const DAY_MS = 24 * 60 * 60_000;

const ROLES = ["planner", "worker", "fast"] as const;
const UNPROBED_KINDS = new Set<ProviderConfig["kind"]>(["webllm", "ollama", "anthropic"]);

export function probeKey(provider: string, model: string): string {
  return `${provider}/${model}`;
}

export function isFreeServerProvider(provider: ProviderConfig, env: Env): boolean {
  if (provider.terms !== "public-demo-ok" || UNPROBED_KINDS.has(provider.kind)) return false;
  return isProviderAvailable(provider, env, {
    audience: "public-demo",
    environment: "server",
    classification: "public",
  });
}

export interface ProbeTargetOptions {
  includeOffline?: boolean;
}

export function isMeteredProvider(provider: ProviderConfig): boolean {
  return (
    provider.limits?.requestsPerDay !== undefined || provider.limits?.maxConcurrent !== undefined
  );
}

export function probeIntervalMs(provider: ProviderConfig, entriesOnProvider: number): number {
  const perDay = provider.limits?.requestsPerDay;
  if (perDay !== undefined)
    return Math.max(
      FREE_PROBE_LIMITS.keylessEveryMs,
      Math.ceil(
        (DAY_MS * Math.max(1, entriesOnProvider)) / (perDay * FREE_PROBE_LIMITS.dailyShare),
      ),
    );
  if (provider.keyless || isMeteredProvider(provider)) return FREE_PROBE_LIMITS.keylessEveryMs;
  return 0;
}

export function probeKinds(entry: ChainEntry): ProbeKind[] {
  return entry.supportsTools && !isMeteredProvider(entry.provider) ? ["text", "tool"] : ["text"];
}

export function freeProbeTargets(
  config: ModelsConfig,
  env: Env,
  lastProbedAt: ReadonlyMap<string, number>,
  now: number,
  options: ProbeTargetOptions = {},
): ChainEntry[] {
  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const seen = new Set<string>();
  const candidates: ChainEntry[] = [];
  for (const role of ROLES) {
    for (const entry of config.roles[role]) {
      const key = probeKey(entry.provider, entry.model);
      if (seen.has(key)) continue;
      if (entry.interactive === false && options.includeOffline !== true) continue;
      seen.add(key);
      const provider = providers.get(entry.provider);
      if (provider === undefined || !isFreeServerProvider(provider, env)) continue;
      candidates.push({
        role,
        provider,
        model: entry.model,
        ...(entry.displayName === undefined ? {} : { displayName: entry.displayName }),
        contextWindow: entry.contextWindow,
        supportsTools: entry.supportsTools,
        quirks: entry.quirks ?? [],
        ...(entry.reasoningEffort === undefined ? {} : { reasoningEffort: entry.reasoningEffort }),
        ...(entry.maxOutputTokens === undefined ? {} : { maxOutputTokens: entry.maxOutputTokens }),
        interactive: entry.interactive !== false,
        unverified: entry.unverified === true || provider.unverified === true,
      });
    }
  }
  const perProvider = new Map<string, number>();
  for (const entry of candidates)
    perProvider.set(entry.provider.id, (perProvider.get(entry.provider.id) ?? 0) + 1);
  return candidates.filter((entry) => {
    const last = lastProbedAt.get(probeKey(entry.provider.id, entry.model));
    const interval = probeIntervalMs(entry.provider, perProvider.get(entry.provider.id) ?? 1);
    return last === undefined || now - last >= interval;
  });
}

export interface ProbeFreeChainInput {
  config: ModelsConfig;
  env: Env;
  lastProbedAt: ReadonlyMap<string, number>;
  createProvider: (entry: ChainEntry) => ModelProvider;
  now?: () => number;
  signal?: AbortSignal;
}

function unbuildableProvider(id: string, error: unknown): ModelProvider {
  const reason = error instanceof Error ? error : new Error("the provider could not be built");
  return {
    id,
    stream: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(reason) }),
    }),
  };
}

function lazyProvider(
  entry: ChainEntry,
  create: (entry: ChainEntry) => ModelProvider,
): () => ModelProvider {
  let built: ModelProvider | undefined;
  return () => {
    if (built !== undefined) return built;
    try {
      built = create(entry);
    } catch (error) {
      built = unbuildableProvider(entry.provider.id, error);
    }
    return built;
  };
}

function ownerSecrets(provider: ProviderConfig, env: Env): string[] {
  return [provider.apiKeyEnv, ...(provider.requiredEnv ?? [])]
    .map((name) => (name === undefined ? undefined : env[name]?.trim()))
    .filter((value): value is string => value !== undefined && value.length >= 8);
}

async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  lane: (item: T) => { id: string; limit: number },
  work: (item: T) => Promise<R[]>,
): Promise<R[]> {
  const results: R[][] = items.map(() => []);
  const pending = items.map((_, index) => index);
  const busy = new Map<string, number>();
  const running = new Set<Promise<void>>();
  let failure: { error: unknown } | undefined;
  const free = (item: T) => {
    const { id, limit } = lane(item);
    return (busy.get(id) ?? 0) < limit;
  };
  while (pending.length > 0 && signal?.aborted !== true && failure === undefined) {
    const pick = pending.findIndex((index) => free(items[index] as T));
    if (running.size >= concurrency || pick === -1) {
      await Promise.race(running);
      continue;
    }
    const [index] = pending.splice(pick, 1) as [number];
    const item = items[index] as T;
    const { id } = lane(item);
    busy.set(id, (busy.get(id) ?? 0) + 1);
    const task: Promise<void> = work(item)
      .then(
        (found) => {
          results[index] = found;
        },
        (error: unknown) => {
          failure ??= { error };
        },
      )
      .finally(() => {
        busy.set(id, (busy.get(id) ?? 1) - 1);
        running.delete(task);
      });
    running.add(task);
  }
  await Promise.all(running);
  if (failure !== undefined) throw failure.error;
  return results.flat();
}

export async function probeFreeChain(input: ProbeFreeChainInput): Promise<ProbeResult[]> {
  const now = input.now ?? Date.now;
  const targets = freeProbeTargets(input.config, input.env, input.lastProbedAt, now()).slice(
    0,
    FREE_PROBE_LIMITS.maxEntries,
  );
  const signal = input.signal;
  const aborted = () => signal?.aborted === true;
  return runPool(
    targets,
    FREE_PROBE_LIMITS.concurrency,
    signal,
    (entry) => ({
      id: entry.provider.id,
      limit: entry.provider.limits?.maxConcurrent ?? FREE_PROBE_LIMITS.concurrency,
    }),
    async (entry) => {
      const provider = lazyProvider(entry, input.createProvider);
      const results: ProbeResult[] = [];
      for (const kind of probeKinds(entry)) {
        if (aborted()) break;
        if (dailyAllowanceLeft(entry.provider, now()) === 0) break;
        takeDailyAllowance(entry.provider, now());
        const result = await probeEntry(entry, provider(), {
          kind,
          now,
          secrets: ownerSecrets(entry.provider, input.env),
          ...(signal === undefined ? {} : { signal }),
        });
        if (aborted() && !result.ok) break;
        results.push(result);
      }
      return results;
    },
  );
}
