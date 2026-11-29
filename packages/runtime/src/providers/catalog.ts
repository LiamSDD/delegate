import { z } from "zod";

import providersJson from "../../../../config/providers.json";
import { ModelRoleSchema } from "../model-roles";
import { ModelPriceSchema } from "../pricing";
import { EFFORT_LEVELS, type EffortLevel } from "./types";

export const CREDENTIAL_FIELD_NAMES = [
  "apiKey",
  "workspaceId",
  "organization",
  "project",
  "endpoint",
  "deployment",
  "region",
  "accessKeyId",
  "secretAccessKey",
  "sessionToken",
  "projectId",
  "location",
  "serviceAccountJson",
  "accessToken",
  "baseUrl",
  "billTo",
  "teamId",
] as const;
export const CredentialFieldNameSchema = z.enum(CREDENTIAL_FIELD_NAMES);
export type CredentialFieldName = z.infer<typeof CredentialFieldNameSchema>;

export const AUTH_STYLES = [
  "bearer",
  "x-api-key",
  "api-key",
  "vertex-oauth",
  "bedrock-sigv4",
  "none",
] as const;
export type AuthStyle = (typeof AUTH_STYLES)[number];

export const ADAPTERS = ["openai-compatible", "openai-responses", "anthropic", "sandbox"] as const;
export type AdapterKind = (typeof ADAPTERS)[number];

export const VALIDATION_KINDS = [
  "models",
  "openrouter-key",
  "deepseek-balance",
  "xai-api-key",
  "none",
] as const;
export type ValidationKind = (typeof VALIDATION_KINDS)[number];

export const CatalogFieldSchema = z.strictObject({
  name: CredentialFieldNameSchema,
  label: z.string().min(1),
  secret: z.boolean(),
  required: z.boolean(),
  alternativeTo: z.array(CredentialFieldNameSchema).min(1).optional(),
  help: z.string().min(1).optional(),
});
export type CatalogField = z.infer<typeof CatalogFieldSchema>;

export const EffortLevelSchema = z.enum(EFFORT_LEVELS);

export const EFFORT_LABELS: Readonly<Record<EffortLevel, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export const EffortParameterSchema = z
  .strictObject({
    levels: z.array(EffortLevelSchema).min(1),
    default: EffortLevelSchema,
    unverified: z.boolean().optional(),
  })
  .refine((effort) => new Set(effort.levels).size === effort.levels.length, {
    error: "effort levels must not repeat",
  })
  .refine((effort) => effort.levels.includes(effort.default), {
    error: "the default effort must be one of the levels",
  });
export type EffortParameter = z.infer<typeof EffortParameterSchema>;

export const ModelParametersSchema = z.strictObject({
  effort: EffortParameterSchema.optional(),
  maxOutputTokens: z.number().int().positive().optional(),
});
export type ModelParameters = z.infer<typeof ModelParametersSchema>;

export const CatalogModelSchema = z.strictObject({
  id: z.string().min(1),
  displayName: z.string().min(1),
  contextWindow: z.number().int().positive(),
  supportsTools: z.boolean(),
  supportsImages: z.boolean().optional(),
  roles: z.array(ModelRoleSchema).min(1),
  price: ModelPriceSchema.optional(),
  unverified: z.boolean().optional(),
  parameters: ModelParametersSchema,
});
export type CatalogModel = z.infer<typeof CatalogModelSchema>;

const KeyHintSchema = z.strictObject({
  pattern: z.string().refine((pattern) => {
    try {
      new RegExp(pattern);
      return true;
    } catch {
      return false;
    }
  }, "key hint pattern must compile"),
  meaning: z.string().min(1),
  severity: z.enum(["info", "warn"]),
});

export const CatalogProviderSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    adapter: z.enum(ADAPTERS),
    auth: z.enum(AUTH_STYLES),
    baseUrl: z.string().min(1),
    chatPath: z.string().startsWith("/").optional(),
    extraHeaders: z.record(z.string(), z.string()).optional(),
    fieldHeaders: z.partialRecord(CredentialFieldNameSchema, z.string().min(1)).optional(),
    fields: z.array(CatalogFieldSchema).min(1),
    keyHints: z.array(KeyHintSchema),
    validation: z.strictObject({ kind: z.enum(VALIDATION_KINDS), path: z.string() }),
    freeTier: z
      .strictObject({ summary: z.string().min(1), dataUse: z.string().min(1).optional() })
      .optional(),
    custom: z.boolean().optional(),
    hostSuffixes: z
      .array(z.string().regex(/^\.[a-z0-9.-]+$/))
      .min(1)
      .optional(),
    docsUrl: z.url(),
    defaultModels: z.array(CatalogModelSchema),
    modelDefaults: ModelParametersSchema.optional(),
  })
  .superRefine((provider, context) => {
    const names = new Set(provider.fields.map((field) => field.name));
    if (names.size !== provider.fields.length)
      context.addIssue({ code: "custom", message: `${provider.id} repeats a field` });
    for (const field of provider.fields)
      for (const other of field.alternativeTo ?? [])
        if (!names.has(other))
          context.addIssue({
            code: "custom",
            message: `${provider.id}.${field.name} names a missing alternative ${other}`,
          });
    for (const placeholder of provider.baseUrl.matchAll(/\{(\w+)\}/g))
      if (!names.has(placeholder[1] as CredentialFieldName))
        context.addIssue({
          code: "custom",
          message: `${provider.id} base URL uses {${String(placeholder[1])}} with no such field`,
        });
    if (
      provider.adapter === "sandbox" &&
      (provider.defaultModels.length > 0 || provider.validation.kind !== "none")
    )
      context.addIssue({
        code: "custom",
        message: `${provider.id} is a sandbox entry and lists no models or key check`,
      });
    const { kind, path } = provider.validation;
    if (kind !== "none" && !path.startsWith("/") && !path.startsWith("https://"))
      context.addIssue({ code: "custom", message: `${provider.id} validation path` });
    for (const placeholder of path.matchAll(/\{(\w+)\}/g))
      if (!names.has(placeholder[1] as CredentialFieldName))
        context.addIssue({
          code: "custom",
          message: `${provider.id} validation path uses {${String(placeholder[1])}} with no such field`,
        });
  });
export type CatalogProvider = z.infer<typeof CatalogProviderSchema>;

export const ProviderCatalogSchema = z
  .strictObject({
    version: z.literal(1),
    checkedOn: z.iso.date(),
    providers: z.array(CatalogProviderSchema).min(1),
  })
  .refine(
    (catalog) => new Set(catalog.providers.map((p) => p.id)).size === catalog.providers.length,
    "provider ids must be unique",
  );
export type ProviderCatalog = z.infer<typeof ProviderCatalogSchema>;

export function parseProviderCatalog(input: unknown): ProviderCatalog {
  return ProviderCatalogSchema.parse(input);
}

export const SANDBOX_PROVIDER_ID = "vercel-sandbox" as const;

export function isSandboxProvider(provider: Pick<CatalogProvider, "adapter">): boolean {
  return provider.adapter === "sandbox";
}

let everything: ProviderCatalog | undefined;
let models: ProviderCatalog | undefined;

export function loadCredentialCatalog(): ProviderCatalog {
  everything ??= parseProviderCatalog(providersJson);
  return everything;
}

export function loadProviderCatalog(): ProviderCatalog {
  if (models === undefined) {
    const catalog = loadCredentialCatalog();
    models = {
      ...catalog,
      providers: catalog.providers.filter((provider) => !isSandboxProvider(provider)),
    };
  }
  return models;
}

export function endpointFromFields(provider: CatalogProvider): boolean {
  return provider.custom === true || /\{(endpoint|baseUrl)\}/.test(provider.baseUrl);
}

export function catalogProvider(catalog: ProviderCatalog, id: string): CatalogProvider {
  const provider = catalog.providers.find((candidate) => candidate.id === id);
  if (provider === undefined) throw new Error(`Unknown provider ${id}`);
  return provider;
}

export function modelParameters(provider: CatalogProvider, modelId: string): ModelParameters {
  const known = provider.defaultModels.find((model) => model.id === modelId);
  return known?.parameters ?? provider.modelDefaults ?? {};
}

export function modelEffort(
  provider: CatalogProvider,
  modelId: string,
  requested: EffortLevel | null | undefined,
): EffortLevel | undefined {
  if (requested === null || requested === undefined) return undefined;
  return modelParameters(provider, modelId).effort?.levels.includes(requested) === true
    ? requested
    : undefined;
}

export function modelDisplayName(provider: CatalogProvider, modelId: string): string {
  return provider.defaultModels.find((model) => model.id === modelId)?.displayName ?? modelId;
}
