import {
  keyHintsFor,
  keyTail,
  loadProviderCatalog,
  normaliseSecretInput,
  type CatalogField,
  type CatalogProvider,
  type EffortLevel,
  type KeyHint,
} from "@delegate/runtime/catalog";

export const MODELS_COPY = {
  title: "Models",
  intro:
    "Use your own API key for any provider. Delegate stores it encrypted, never shows it again and never sends it to a model.",
  keysExpire: (date: string) =>
    `Saved keys are kept with this browser's workspace and deleted on ${date}.`,
  fallback: "Fall back to free models when mine fail",
  useFree: "Use the free models everywhere instead of my keys",
  runCap: "Spend limit per run",
  monthCap: "Spend limit per month",
  tokenCap: "Unknown-price models: token limit per run",
  anyModel:
    "Type any model id the provider serves, including ones released after this page was written.",
  listStale:
    "The change was saved, but the list could not be refreshed. Reload the page to see it.",
  savingOff:
    "This deployment cannot store keys, so adding one is switched off. The free models keep working for every run, chat and build.",
  savingOffOperator:
    "Set DELEGATE_ENCRYPTION_KEY (32 bytes, for example from openssl rand -hex 32) in the server environment and restart to turn key saving on.",
} as const;

export const BUILD_SANDBOX_COPY = {
  title: "Build sandbox",
  lede: "Code builds run on Delegate's shared Vercel Sandbox time. Add your own Vercel access token, team and project to run them on your own Vercel account instead. If Vercel refuses the token, the build says so and uses the shared time while it lasts.",
  empty: "No sandbox saved. Builds use Delegate's shared sandbox time.",
} as const;

export const POPULAR_PROVIDERS = ["anthropic", "openai", "gemini", "openrouter", "groq", "mistral"];

export function orderedProviders(catalog = loadProviderCatalog()): CatalogProvider[] {
  const rank = (id: string) => {
    const index = POPULAR_PROVIDERS.indexOf(id);
    return index === -1 ? POPULAR_PROVIDERS.length : index;
  };
  return [...catalog.providers].sort(
    (a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name),
  );
}

export interface FieldView {
  field: CatalogField;
  required: boolean;
  requiredText: string | null;
}

export function fieldsFor(provider: CatalogProvider): FieldView[] {
  return provider.fields.map((field) => {
    const alternatives = field.alternativeTo
      ?.map((name) => provider.fields.find((other) => other.name === name)?.label ?? name)
      .join(" and ");
    return {
      field,
      required: field.required,
      requiredText: field.required
        ? "Required"
        : alternatives === undefined
          ? null
          : `Or ${alternatives}`,
    };
  });
}

export function pastedKeyPreview(
  provider: CatalogProvider,
  raw: string,
): { tail: string; hints: KeyHint[] } | null {
  const cleaned = normaliseSecretInput(raw);
  if (cleaned === "") return null;
  return { tail: keyTail(cleaned), hints: keyHintsFor(provider, cleaned) };
}

export interface CheckLike {
  status: "valid" | "invalid" | "no_credit" | "needs_field" | "unreachable";
  message: string;
  models: string[];
}

export const CREDENTIAL_STATUS_TEXT: Readonly<Record<CheckLike["status"], string>> = {
  valid: "works",
  invalid: "rejected",
  no_credit: "no credit",
  needs_field: "missing a field",
  unreachable: "not reached",
};

export function checkMessage(check: CheckLike): { tone: "ok" | "warn" | "error"; text: string } {
  if (check.status === "valid") {
    const count = check.models.length;
    return {
      tone: "ok",
      text:
        count === 0
          ? check.message
          : `Key works. ${String(count)} ${count === 1 ? "model" : "models"} available.`,
    };
  }
  return { tone: check.status === "unreachable" ? "warn" : "error", text: check.message };
}

export function modelSuggestions(provider: CatalogProvider, live: readonly string[]): string[] {
  return [...new Set([...provider.defaultModels.map((model) => model.id), ...live])];
}

export interface RoleEntry {
  credentialId: string;
  model: string;
  effort?: EffortLevel | null;
  contextWindow?: number | null | undefined;
  supportsTools?: boolean | undefined;
}

export type RoleEntries = Record<"planner" | "worker" | "fast", RoleEntry[]>;

export function withModel(entry: RoleEntry, model: string): RoleEntry {
  return { credentialId: entry.credentialId, model, effort: null };
}

export interface SettingsFields {
  fallbackToFree: boolean;
  useFreeModels: boolean;
  runCapUsd: number;
  monthCapUsd: number;
  unpricedTokenCap: number;
}

export const DEFAULT_MODEL_SETTINGS: Readonly<SettingsFields & { monthSpentUsd: number }> = {
  fallbackToFree: false,
  useFreeModels: false,
  runCapUsd: 2,
  monthCapUsd: 20,
  unpricedTokenCap: 300_000,
  monthSpentUsd: 0,
};

export function settingsRequest(roles: RoleEntries, caps: SettingsFields) {
  const clean = (entries: RoleEntries["planner"]) =>
    entries.flatMap((entry) => {
      const model = entry.model.trim();
      if (model === "") return [];
      const effort = entry.effort ?? null;
      return [
        {
          credentialId: entry.credentialId,
          model,
          ...(effort === null ? {} : { effort }),
          ...(entry.contextWindow === undefined ? {} : { contextWindow: entry.contextWindow }),
          ...(entry.supportsTools === undefined ? {} : { supportsTools: entry.supportsTools }),
        },
      ];
    });
  return {
    roles: { planner: clean(roles.planner), worker: clean(roles.worker), fast: clean(roles.fast) },
    fallbackToFree: caps.fallbackToFree,
    useFreeModels: caps.useFreeModels,
    runCapUsd: caps.runCapUsd,
    monthCapUsd: caps.monthCapUsd,
    unpricedTokenCap: caps.unpricedTokenCap,
  };
}
