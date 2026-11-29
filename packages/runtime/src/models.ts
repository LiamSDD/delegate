import { z } from "zod";

import { type RunByok } from "./byok";
import { type ModelRole } from "./events";
import { ModelPriceSchema, type ModelPrice } from "./pricing";
import {
  loadProviderCatalog,
  modelEffort,
  modelParameters,
  type CatalogProvider,
} from "./providers/catalog";
import { type EffortLevel } from "./providers/types";

export const PROVIDER_KINDS = ["openai-compatible", "anthropic", "webllm", "ollama"] as const;
export const PROVIDER_TERMS = ["public-demo-ok", "evaluation-only", "local-only", "byok"] as const;
export const DATA_CLASSIFICATIONS = ["public", "internal", "confidential", "restricted"] as const;
export const DataClassificationSchema = z.enum(DATA_CLASSIFICATIONS);
export type DataClassification = z.infer<typeof DataClassificationSchema>;
export const DEFAULT_CLASSIFICATION: DataClassification = "internal";
export const PUBLIC_DEMO_TERMS: readonly (typeof PROVIDER_TERMS)[number][] = [
  "public-demo-ok",
  "local-only",
];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

export { ModelPriceSchema, type ModelPrice } from "./pricing";

export const ProviderConfigSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  kind: z.enum(PROVIDER_KINDS),
  baseUrl: z.string().min(1).optional(),
  chatPath: z.string().startsWith("/").optional(),
  apiKeyEnv: envName.optional(),
  requiredEnv: z.array(envName).optional(),
  keyless: z.boolean(),
  terms: z.enum(PROVIDER_TERMS),
  maxClassification: DataClassificationSchema,
  dataPolicy: z.string().min(1),
  limits: z
    .strictObject({
      requestsPerMinute: z.number().positive().optional(),
      modelRequestsPerMinute: z.number().positive().optional(),
      requestsPerDay: z.number().int().positive().optional(),
      tokensPerMinute: z.number().positive().optional(),
      maxConcurrent: z.number().int().positive().optional(),
      scope: z.enum(["run", "process"]).optional(),
    })
    .optional(),
  pricing: z.record(z.string(), ModelPriceSchema).optional(),
  unverified: z.boolean().optional(),
  notes: z.string().optional(),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const REASONING_EFFORTS = ["low", "medium", "high"] as const;
export const ReasoningEffortSchema = z.enum(REASONING_EFFORTS);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const RoleEntrySchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  displayName: z.string().min(1).max(60).optional(),
  contextWindow: z.number().int().positive(),
  supportsTools: z.boolean(),
  supportsImages: z.boolean().optional(),
  quirks: z.array(z.string().min(1)).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  interactive: z.boolean().optional(),
  unverified: z.boolean().optional(),
});
export type RoleEntry = z.infer<typeof RoleEntrySchema>;

export const EMBEDDING_QUIRKS = ["input-type", "dimensions-param", "truncate-end"] as const;

export const EmbeddingEntrySchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  dimensions: z.number().int().positive(),
  maxBatch: z.number().int().positive().max(256),
  quirks: z.array(z.enum(EMBEDDING_QUIRKS)).optional(),
  unverified: z.boolean().optional(),
  notes: z.string().optional(),
});
export type EmbeddingEntry = z.infer<typeof EmbeddingEntrySchema>;

export const EmbeddingsConfigSchema = z.strictObject({
  dimensions: z.number().int().positive(),
  chain: z.array(EmbeddingEntrySchema),
});
export type EmbeddingsConfig = z.infer<typeof EmbeddingsConfigSchema>;

export const ModelsConfigSchema = z
  .strictObject({
    $schema: z.string().optional(),
    version: z.literal(1),
    providers: z.array(ProviderConfigSchema),
    roles: z.strictObject({
      planner: z.array(RoleEntrySchema),
      worker: z.array(RoleEntrySchema),
      fast: z.array(RoleEntrySchema),
    }),
    embeddings: EmbeddingsConfigSchema.optional(),
  })
  .superRefine((config, ctx) => {
    const providers = new Map<string, ProviderConfig>();
    for (const provider of config.providers) {
      if (providers.has(provider.id)) {
        ctx.addIssue({ code: "custom", message: `Duplicate provider id ${provider.id}` });
      }
      providers.set(provider.id, provider);
      if (!provider.keyless && provider.apiKeyEnv === undefined) {
        ctx.addIssue({
          code: "custom",
          message: `Provider ${provider.id} needs apiKeyEnv or keyless: true`,
        });
      }
      if (
        (provider.kind === "openai-compatible" || provider.kind === "ollama") &&
        provider.baseUrl === undefined
      ) {
        ctx.addIssue({ code: "custom", message: `Provider ${provider.id} needs a baseUrl` });
      }
      if (provider.baseUrl !== undefined) {
        const problem = baseUrlProblem(
          provider,
          provider.baseUrl.replace(/\$\{[A-Z][A-Z0-9_]*\}/g, "placeholder"),
        );
        if (problem !== undefined) ctx.addIssue({ code: "custom", message: problem });
      }
    }
    for (const role of ["planner", "worker", "fast"] as const) {
      for (const entry of config.roles[role]) {
        const provider = providers.get(entry.provider);
        if (provider === undefined) {
          ctx.addIssue({
            code: "custom",
            message: `Role ${role} references unknown provider ${entry.provider}`,
          });
          continue;
        }
        if (provider.terms === "byok" && provider.pricing?.[entry.model] === undefined) {
          ctx.addIssue({
            code: "custom",
            message: `BYOK model ${provider.id}/${entry.model} in role ${role} needs pricing`,
          });
        }
      }
    }
    for (const entry of config.embeddings?.chain ?? []) {
      if (!providers.has(entry.provider))
        ctx.addIssue({
          code: "custom",
          message: `Embeddings reference unknown provider ${entry.provider}`,
        });
      if (entry.dimensions !== config.embeddings?.dimensions)
        ctx.addIssue({
          code: "custom",
          message: `Embedding model ${entry.provider}/${entry.model} has ${entry.dimensions} dimensions; the store expects ${config.embeddings?.dimensions}`,
        });
    }
  });
export type ModelsConfig = z.infer<typeof ModelsConfigSchema>;

export function parseModelsConfig(input: unknown): ModelsConfig {
  return ModelsConfigSchema.parse(input);
}

export const LATENCY_MODES = ["interactive", "offline"] as const;
export type LatencyMode = (typeof LATENCY_MODES)[number];

export type Env = Readonly<Record<string, string | undefined>>;

export interface ChainContext {
  config: ModelsConfig;
  byok?: RunByok;
  audience: "public-demo" | "owner";
  environment: "server" | "browser";
  classification: DataClassification;
  byokKeys?: Readonly<Record<string, string | undefined>>;
  localOptIn?: boolean;
  latency?: LatencyMode;
}

export interface ChainEntry {
  role: ModelRole;
  provider: ProviderConfig;
  model: string;
  displayName?: string;
  contextWindow: number;
  supportsTools: boolean;
  supportsImages?: boolean;
  quirks: string[];
  reasoningEffort?: EffortLevel;
  maxOutputTokens?: number;
  interactive: boolean;
  unverified: boolean;
  credentialId?: string;
  price?: ModelPrice | null;
}

function hasEnv(env: Env, name: string | undefined): boolean {
  if (name === undefined) return false;
  const value = env[name];
  return value !== undefined && value.trim() !== "";
}

function companionsPresent(provider: ProviderConfig, env: Env): boolean {
  return (provider.requiredEnv ?? []).every((name) => hasEnv(env, name));
}

function classificationRank(classification: DataClassification | undefined): number {
  return DATA_CLASSIFICATIONS.indexOf(classification ?? DEFAULT_CLASSIFICATION);
}

export function allowsClassification(
  provider: ProviderConfig,
  classification: DataClassification | undefined,
): boolean {
  return classificationRank(classification) <= classificationRank(provider.maxClassification);
}

function visitorKeySupplied(provider: ProviderConfig, context: Omit<ChainContext, "config">) {
  const key = context.byokKeys?.[provider.id];
  return key !== undefined && key.trim() !== "";
}

export function isProviderAvailable(
  provider: ProviderConfig,
  env: Env,
  context: Omit<ChainContext, "config">,
): boolean {
  if (!allowsClassification(provider, context.classification)) return false;
  if (context.audience === "public-demo") {
    const allowed =
      PUBLIC_DEMO_TERMS.includes(provider.terms) ||
      (provider.terms === "byok" && visitorKeySupplied(provider, context));
    if (!allowed) return false;
  }
  if (provider.kind === "webllm") return context.environment === "browser";
  if (provider.kind === "ollama")
    return context.environment === "server" && context.localOptIn === true;
  if (provider.terms === "byok") {
    if (visitorKeySupplied(provider, context)) return true;
    return (
      context.audience !== "public-demo" &&
      hasEnv(env, provider.apiKeyEnv) &&
      companionsPresent(provider, env)
    );
  }
  if (!companionsPresent(provider, env)) return false;
  return provider.keyless || hasEnv(env, provider.apiKeyEnv);
}

export function byokProviderConfig(provider: CatalogProvider): ProviderConfig {
  return {
    id: provider.id,
    kind: provider.adapter === "anthropic" ? "anthropic" : "openai-compatible",
    keyless: false,
    terms: "byok",
    maxClassification: "confidential",
    dataPolicy: `Your own ${provider.name} account; its terms apply.`,
  };
}

function byokEntries(role: ModelRole, byok: RunByok | undefined): ChainEntry[] {
  if (byok === undefined) return [];
  const catalog = loadProviderCatalog();
  const providers = new Map(byok.credentials.map((c) => [c.credentialId, c.providerId]));
  return byok.roles[role].flatMap((entry): ChainEntry[] => {
    const providerId = providers.get(entry.credentialId);
    const provider = catalog.providers.find((candidate) => candidate.id === providerId);
    if (provider === undefined) return [];
    const known = provider.defaultModels.find((model) => model.id === entry.model);
    const effort = modelEffort(provider, entry.model, entry.effort);
    const { maxOutputTokens } = modelParameters(provider, entry.model);
    return [
      {
        role,
        provider: byokProviderConfig(provider),
        model: entry.model,
        displayName: known?.displayName ?? entry.model,
        contextWindow: entry.contextWindow,
        supportsTools: entry.supportsTools,
        ...(known?.supportsImages === true ? { supportsImages: true } : {}),
        quirks: [],
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        interactive: true,
        unverified: known?.unverified === true || known === undefined,
        credentialId: entry.credentialId,
        price: entry.price,
      },
    ];
  });
}

export function resolveChain(role: ModelRole, env: Env, context: ChainContext): ChainEntry[] {
  const providers = new Map(context.config.providers.map((provider) => [provider.id, provider]));
  const own = byokEntries(role, context.byok);
  if (own.length > 0 && context.byok?.fallbackToFree === false) return own;
  const chain: ChainEntry[] = [...own];
  const offline = context.latency === "offline";
  for (const entry of context.config.roles[role]) {
    const interactive = entry.interactive !== false;
    if (!interactive && !offline) continue;
    const provider = providers.get(entry.provider);
    if (provider === undefined || !isProviderAvailable(provider, env, context)) continue;
    chain.push({
      role,
      provider,
      model: entry.model,
      ...(entry.displayName === undefined ? {} : { displayName: entry.displayName }),
      contextWindow: entry.contextWindow,
      supportsTools: entry.supportsTools,
      ...(entry.supportsImages === true ? { supportsImages: true } : {}),
      quirks: entry.quirks ?? [],
      ...(entry.reasoningEffort === undefined ? {} : { reasoningEffort: entry.reasoningEffort }),
      ...(entry.maxOutputTokens === undefined ? {} : { maxOutputTokens: entry.maxOutputTokens }),
      interactive,
      unverified: entry.unverified === true || provider.unverified === true,
    });
  }
  return chain;
}

function baseUrlProblem(provider: ProviderConfig, url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `Provider ${provider.id} baseUrl is not a valid URL`;
  }
  if (parsed.protocol === "https:") return undefined;
  const localHttp =
    parsed.protocol === "http:" &&
    (provider.kind === "ollama" ||
      (provider.terms === "local-only" && LOOPBACK_HOSTS.has(parsed.hostname)));
  if (localHttp) return undefined;
  return `Provider ${provider.id} baseUrl must use https (http is allowed only for local providers on loopback)`;
}

export function resolveBaseUrl(provider: ProviderConfig, env: Env): string | undefined {
  if (provider.baseUrl === undefined) return undefined;
  const resolved = provider.baseUrl.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (_match, name: string) => {
    const value = env[name];
    if (value === undefined || value.trim() === "") {
      throw new Error(`Provider ${provider.id} baseUrl needs env ${name}`);
    }
    return encodeURIComponent(value);
  });
  const problem = baseUrlProblem(provider, resolved);
  if (problem !== undefined) throw new Error(problem);
  return resolved;
}
