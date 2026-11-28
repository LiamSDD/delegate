import { z } from "zod";

import { MODEL_ROLES, type ModelRole } from "../events";
import { resolveBaseUrl, type Env, type ModelsConfig, type ProviderConfig } from "../models";
import { readBoundedText } from "../providers/sse";
import { isFreeServerProvider, probeKey } from "./chain";
import { cleanDetail, ProbeResultSchema, type ProbeResult } from "./probe";

export const CATALOGUE_TIMEOUT_MS = 10_000;
export const CATALOGUE_MAX_BYTES = 8 * 1024 * 1024;

export interface DriftWarning {
  provider: string;
  model: string;
  roles: ModelRole[];
  message: string;
}

const ModelListingSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });

export function parseModelListing(body: unknown): string[] {
  return ModelListingSchema.parse(body).data.map((model) => model.id.replace(/^models\//, ""));
}

export function rolesUsing(config: ModelsConfig, provider: string, model: string): ModelRole[] {
  return MODEL_ROLES.filter((role) =>
    config.roles[role].some((entry) => entry.provider === provider && entry.model === model),
  );
}

export function driftMessage(provider: string, model: string, roles: readonly ModelRole[]): string {
  return `${provider} no longer lists ${model} (used by ${roles.join(", ")})`;
}

function configuredEntries(config: ModelsConfig): { provider: string; model: string }[] {
  const seen = new Set<string>();
  const entries: { provider: string; model: string }[] = [];
  for (const role of MODEL_ROLES)
    for (const entry of config.roles[role]) {
      const key = probeKey(entry.provider, entry.model);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ provider: entry.provider, model: entry.model });
    }
  return entries;
}

function listingOf(
  listings: Readonly<Record<string, readonly string[]>>,
  provider: string,
): readonly string[] | undefined {
  return Object.hasOwn(listings, provider) ? listings[provider] : undefined;
}

export function detectCatalogueDrift(
  config: ModelsConfig,
  listings: Readonly<Record<string, readonly string[]>>,
): DriftWarning[] {
  const warnings: DriftWarning[] = [];
  for (const entry of configuredEntries(config)) {
    const listing = listingOf(listings, entry.provider);
    if (listing === undefined || listing.includes(entry.model)) continue;
    const roles = rolesUsing(config, entry.provider, entry.model);
    warnings.push({ ...entry, roles, message: driftMessage(entry.provider, entry.model, roles) });
  }
  return warnings;
}

export interface ModelListingOptions {
  env?: Env;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchModelListing(
  provider: ProviderConfig,
  apiKey: string | undefined,
  fetchImpl: typeof fetch,
  options: ModelListingOptions = {},
): Promise<string[]> {
  const baseUrl = resolveBaseUrl(provider, options.env ?? {});
  if (baseUrl === undefined) throw new Error(`${provider.id} has no base URL`);
  const timeoutMs = options.timeoutMs ?? CATALOGUE_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal =
    options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]);
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey !== undefined && apiKey !== "") headers.authorization = `Bearer ${apiKey}`;
  const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/models`, {
    method: "GET",
    headers,
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${provider.id} models listing answered HTTP ${String(response.status)}`);
  }
  const text = await readBoundedText(response.body, CATALOGUE_MAX_BYTES, timeoutMs);
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${provider.id} models listing is not JSON`);
  }
  return parseModelListing(body);
}

export function catalogueProviders(config: ModelsConfig, env: Env): ProviderConfig[] {
  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const picked: ProviderConfig[] = [];
  for (const entry of configuredEntries(config)) {
    const provider = providers.get(entry.provider);
    if (provider === undefined || provider.keyless || picked.includes(provider)) continue;
    if (isFreeServerProvider(provider, env)) picked.push(provider);
  }
  return picked;
}

export function catalogueRows(
  config: ModelsConfig,
  provider: string,
  listing: readonly string[],
  measured: { latencyMs: number; probedAt: string },
): ProbeResult[] {
  return configuredEntries(config)
    .filter((entry) => entry.provider === provider)
    .map((entry) => {
      const listed = listing.includes(entry.model);
      const roles = rolesUsing(config, provider, entry.model);
      return ProbeResultSchema.parse({
        provider,
        model: entry.model,
        kind: "catalogue",
        ok: listed,
        latencyMs: measured.latencyMs,
        firstTokenMs: null,
        failure: listed ? null : "unavailable",
        detail: listed ? null : cleanDetail(driftMessage(provider, entry.model, roles), []),
        probedAt: measured.probedAt,
      });
    });
}

export interface ProbeCataloguesInput {
  config: ModelsConfig;
  env: Env;
  fetch?: typeof fetch;
  now?: () => number;
  signal?: AbortSignal;
}

export async function probeCatalogues(input: ProbeCataloguesInput): Promise<ProbeResult[]> {
  const now = input.now ?? Date.now;
  const fetchImpl = input.fetch ?? globalThis.fetch;
  const signal = input.signal;
  const rows = await Promise.all(
    catalogueProviders(input.config, input.env).map(async (provider) => {
      if (signal?.aborted === true) return [];
      const startedAt = now();
      let listing: string[];
      try {
        listing = await fetchModelListing(
          provider,
          provider.apiKeyEnv === undefined ? undefined : input.env[provider.apiKeyEnv],
          fetchImpl,
          { env: input.env, ...(signal === undefined ? {} : { signal }) },
        );
      } catch {
        return [];
      }
      const finishedAt = now();
      return catalogueRows(input.config, provider.id, listing, {
        latencyMs: Math.max(0, Math.round(finishedAt - startedAt)),
        probedAt: new Date(finishedAt).toISOString(),
      });
    }),
  );
  return rows.flat();
}
