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
} as const;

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

export function freeProbeTargets(
  config: ModelsConfig,
  env: Env,
  lastProbedAt: ReadonlyMap<string, number>,
  now: number,
  options: ProbeTargetOptions = {},
): ChainEntry[] {
  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const seen = new Set<string>();
  const targets: ChainEntry[] = [];
  for (const role of ROLES) {
    for (const entry of config.roles[role]) {
      const key = probeKey(entry.provider, entry.model);
      if (seen.has(key)) continue;
      if (entry.interactive === false && options.includeOffline !== true) continue;
      seen.add(key);
      const provider = providers.get(entry.provider);
      if (provider === undefined || !isFreeServerProvider(provider, env)) continue;
      const last = lastProbedAt.get(key);
      if (provider.keyless && last !== undefined && now - last < FREE_PROBE_LIMITS.keylessEveryMs)
        continue;
      targets.push({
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
  return targets;
}

export interface ProbeFreeChainInput {
  config: ModelsConfig;
  env: Env;
  lastProbedAt: ReadonlyMap<string, number>;
  createProvider: (entry: ChainEntry) => ModelProvider;
  now?: () => number;
  signal?: AbortSignal;
}

interface ProbeJob {
  entry: ChainEntry;
  kind: ProbeKind;
  provider: () => ModelProvider;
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
  work: (item: T) => Promise<R | undefined>,
): Promise<R[]> {
  const results: (R | undefined)[] = new Array<R | undefined>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length && signal?.aborted !== true) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results.filter((result): result is R => result !== undefined);
}

export async function probeFreeChain(input: ProbeFreeChainInput): Promise<ProbeResult[]> {
  const now = input.now ?? Date.now;
  const targets = freeProbeTargets(input.config, input.env, input.lastProbedAt, now()).slice(
    0,
    FREE_PROBE_LIMITS.maxEntries,
  );
  const jobs = targets.flatMap((entry): ProbeJob[] => {
    const provider = lazyProvider(entry, input.createProvider);
    return entry.supportsTools
      ? [
          { entry, kind: "text", provider },
          { entry, kind: "tool", provider },
        ]
      : [{ entry, kind: "text", provider }];
  });
  const signal = input.signal;
  return runPool(jobs, FREE_PROBE_LIMITS.concurrency, signal, async (job) => {
    const result = await probeEntry(job.entry, job.provider(), {
      kind: job.kind,
      now,
      secrets: ownerSecrets(job.entry.provider, input.env),
      ...(signal === undefined ? {} : { signal }),
    });
    return signal?.aborted === true && !result.ok ? undefined : result;
  });
}
