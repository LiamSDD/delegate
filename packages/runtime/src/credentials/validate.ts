import { z } from "zod";

import { bearerAuth, headerAuth, ProviderAuthError, type ProviderAuth } from "../providers/auth";
import {
  endpointFromFields,
  isSandboxProvider,
  type CatalogProvider,
  type CredentialFieldName,
} from "../providers/catalog";
import { bedrockSigV4, vertexOAuth } from "../providers/cloud-auth";
import { classifyCredit, parseErrorBody } from "../providers/types";
import { redactSecrets } from "../redact";
import { keyHintsFor } from "./input";

export type CredentialValues = Readonly<Partial<Record<CredentialFieldName, string>>>;

export type CredentialStatus = "valid" | "invalid" | "no_credit" | "needs_field" | "unreachable";

export interface CredentialCheck {
  status: CredentialStatus;
  message: string;
  models: string[];
  credit?: { remaining: number | null; currency: string | null; freeDailyRemaining?: number };
  warnings: string[];
}

export interface ValidateDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  guardUrl?: (url: string) => Promise<typeof fetch | undefined>;
}

const VALIDATION_TIMEOUT_MS = 10_000;
const OPENROUTER_FREE_DAILY = { withoutCredits: 50, withCredits: 1000 };

const has = (values: CredentialValues, name: CredentialFieldName): boolean =>
  (values[name]?.trim() ?? "") !== "";

export function missingFields(
  provider: CatalogProvider,
  values: CredentialValues,
): CredentialFieldName[] {
  return provider.fields
    .filter((field) => {
      if (has(values, field.name)) return false;
      if (field.alternativeTo !== undefined)
        return !field.alternativeTo.every((other) => has(values, other));
      return field.required;
    })
    .map((field) => field.name);
}

const FIELD_FORMATS: Partial<Record<CredentialFieldName, { pattern: RegExp; message: string }>> = {
  region: { pattern: /^[a-z]{2}(-[a-z]+)+-\d$/, message: "Region must look like us-east-1." },
  projectId: {
    pattern: /^(?:[a-z0-9][a-z0-9.-]*[a-z0-9]:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
    message: "Project id must be the id from the Google Cloud console, such as acme-prod.",
  },
  location: {
    pattern: /^(?:global|us|eu|[a-z]+-[a-z]+\d+)$/,
    message: "Location must be global or a region such as us-central1.",
  },
};

export class CredentialFieldError extends Error {
  override readonly name = "CredentialFieldError";
}

export function malformedFields(
  provider: CatalogProvider,
  values: CredentialValues,
): CredentialFieldName[] {
  if (isSandboxProvider(provider)) return [];
  return provider.fields
    .map((field) => field.name)
    .filter((name) => {
      const format = FIELD_FORMATS[name];
      const value = values[name]?.trim() ?? "";
      return format !== undefined && value !== "" && !format.pattern.test(value);
    });
}

export function fieldFormatProblem(
  provider: CatalogProvider,
  values: CredentialValues,
): string | undefined {
  const names = malformedFields(provider, values);
  if (names.length === 0) return undefined;
  return names.map((name) => FIELD_FORMATS[name]?.message ?? `${name} is not valid.`).join(" ");
}

function fill(template: string, values: CredentialValues): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = values[name as CredentialFieldName]?.trim() ?? "";
    const format = FIELD_FORMATS[name as CredentialFieldName];
    if (format !== undefined && !format.pattern.test(value))
      throw new CredentialFieldError(format.message);
    return name === "endpoint" || name === "baseUrl"
      ? value.replace(/\/+$/, "")
      : encodeURIComponent(value);
  });
}

export function baseUrlFor(provider: CatalogProvider, values: CredentialValues): string {
  if (provider.custom === true && has(values, "baseUrl"))
    return (values.baseUrl ?? "").trim().replace(/\/+$/, "");
  return fill(provider.baseUrl, values).replace(/\/+$/, "");
}

function primaryAuth(
  provider: CatalogProvider,
  values: CredentialValues,
  deps: { fetchImpl?: typeof fetch; now?: () => Date },
): ProviderAuth | undefined {
  const apiKey = values.apiKey?.trim() ?? "";
  switch (provider.auth) {
    case "none":
      return apiKey === "" ? undefined : bearerAuth(apiKey);
    case "bearer":
      return apiKey === "" ? undefined : bearerAuth(apiKey);
    case "x-api-key":
      return headerAuth("x-api-key", apiKey);
    case "api-key":
      return headerAuth("api-key", apiKey);
    case "vertex-oauth":
      return vertexOAuth({
        ...(has(values, "serviceAccountJson")
          ? { serviceAccountJson: values.serviceAccountJson ?? "" }
          : {}),
        ...(has(values, "accessToken") ? { accessToken: values.accessToken ?? "" } : {}),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
        ...(deps.now === undefined ? {} : { now: deps.now }),
      });
    case "bedrock-sigv4":
      if (apiKey !== "") return bearerAuth(apiKey);
      return bedrockSigV4({
        accessKeyId: values.accessKeyId?.trim() ?? "",
        secretAccessKey: values.secretAccessKey?.trim() ?? "",
        ...(has(values, "sessionToken") ? { sessionToken: values.sessionToken?.trim() ?? "" } : {}),
        region: values.region?.trim() ?? "",
        ...(deps.now === undefined ? {} : { now: deps.now }),
      });
  }
}

export function authFor(
  provider: CatalogProvider,
  values: CredentialValues,
  deps: { fetchImpl?: typeof fetch; now?: () => Date },
): ProviderAuth {
  const primary = primaryAuth(provider, values, deps);
  const fixed: Record<string, string> = { ...provider.extraHeaders };
  for (const [field, header] of Object.entries(provider.fieldHeaders ?? {})) {
    const value = values[field as CredentialFieldName]?.trim() ?? "";
    if (value !== "") fixed[header.toLowerCase()] = value;
  }
  return {
    async headers(request) {
      return { ...fixed, ...(primary === undefined ? {} : await primary.headers(request)) };
    },
  };
}

export function knownSecrets(provider: CatalogProvider, values: CredentialValues): string[] {
  return provider.fields
    .filter((field) => field.secret)
    .map((field) => values[field.name]?.trim() ?? "")
    .filter((value) => value !== "");
}

function validationUrl(provider: CatalogProvider, values: CredentialValues): string {
  const { kind, path } = provider.validation;
  if (path.startsWith("https://")) return fill(path, values);
  const base = baseUrlFor(provider, values);
  return kind === "models" ? `${base}${path}` : `${new URL(base).origin}${path}`;
}

const ModelsSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });
const OpenRouterKeySchema = z.object({
  data: z.object({
    limit_remaining: z.number().nullish(),
    is_free_tier: z.boolean().nullish(),
  }),
});
const DeepSeekBalanceSchema = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(z.object({ currency: z.string(), total_balance: z.string() })).optional(),
});
const XaiKeySchema = z.object({
  api_key_blocked: z.boolean().optional(),
  api_key_disabled: z.boolean().optional(),
  team_blocked: z.boolean().optional(),
});

const result = (
  status: CredentialStatus,
  message: string,
  warnings: string[],
  extra: Partial<CredentialCheck> = {},
): CredentialCheck => ({ status, message, models: [], warnings, ...extra });

function interpretBody(
  provider: CatalogProvider,
  body: unknown,
  warnings: string[],
): CredentialCheck {
  const valid = `${provider.name} accepted this key.`;
  const unexpected = result(
    "unreachable",
    `${provider.name} answered in a way Delegate does not recognise. Try again later.`,
    warnings,
  );
  switch (provider.validation.kind) {
    case "models": {
      const parsed = ModelsSchema.safeParse(body);
      if (!parsed.success) return unexpected;
      return result("valid", valid, warnings, {
        models: parsed.data.data.map((model) => model.id.replace(/^models\//, "")),
      });
    }
    case "openrouter-key": {
      const parsed = OpenRouterKeySchema.safeParse(body);
      if (!parsed.success) return unexpected;
      const free = parsed.data.data.is_free_tier !== false;
      return result("valid", valid, warnings, {
        credit: {
          remaining: parsed.data.data.limit_remaining ?? null,
          currency: "USD",
          freeDailyRemaining: free
            ? OPENROUTER_FREE_DAILY.withoutCredits
            : OPENROUTER_FREE_DAILY.withCredits,
        },
      });
    }
    case "deepseek-balance": {
      const parsed = DeepSeekBalanceSchema.safeParse(body);
      if (!parsed.success) return unexpected;
      if (!parsed.data.is_available)
        return result("no_credit", `Your ${provider.name} account has no credit.`, warnings);
      const first = parsed.data.balance_infos?.[0];
      return result("valid", valid, warnings, {
        credit: {
          remaining: first === undefined ? null : Number(first.total_balance),
          currency: first?.currency ?? null,
        },
      });
    }
    case "xai-api-key": {
      const parsed = XaiKeySchema.safeParse(body);
      if (!parsed.success) return unexpected;
      const {
        api_key_blocked: blocked,
        api_key_disabled: disabled,
        team_blocked: team,
      } = parsed.data;
      if (blocked === true || disabled === true || team === true)
        return result("invalid", `${provider.name} has blocked or disabled this key.`, warnings);
      return result("valid", valid, warnings);
    }
    case "none":
      return result("valid", valid, warnings);
  }
}

export async function validateCredential(
  provider: CatalogProvider,
  values: CredentialValues,
  deps: ValidateDeps,
): Promise<CredentialCheck> {
  const apiKey = values.apiKey?.trim() ?? "";
  const warnings =
    apiKey === ""
      ? []
      : keyHintsFor(provider, apiKey)
          .filter((hint) => hint.severity === "warn")
          .map((hint) => hint.message);
  const missing = missingFields(provider, values);
  if (missing.length > 0) {
    const labels = provider.fields
      .filter((field) => missing.includes(field.name))
      .map((field) => field.label);
    return result("needs_field", `${provider.name} needs: ${labels.join(", ")}.`, warnings);
  }
  const problem = fieldFormatProblem(provider, values);
  if (problem !== undefined) return result("needs_field", problem, warnings);
  if (provider.validation.kind === "none")
    return result(
      "valid",
      `${provider.name} has no way to check a key in advance; it is checked on the first run.`,
      warnings,
    );
  const secrets = knownSecrets(provider, values);
  let url: string;
  let guarded: typeof fetch | undefined;
  try {
    url = validationUrl(provider, values);
    if (endpointFromFields(provider) && deps.guardUrl !== undefined)
      guarded = await deps.guardUrl(url);
  } catch {
    return result("unreachable", "That address is not allowed.", warnings);
  }
  const fetchImpl = guarded ?? deps.fetchImpl ?? globalThis.fetch;
  let response: Response;
  try {
    const headers = await authFor(provider, values, deps).headers({
      method: "GET",
      url,
      body: "",
    });
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      redirect: "error",
      signal: AbortSignal.timeout(VALIDATION_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof ProviderAuthError)
      return result("invalid", redactSecrets(error.message, secrets), warnings);
    return result(
      "unreachable",
      `Could not reach ${provider.name}. Try again in a minute.`,
      warnings,
    );
  }
  let body: unknown;
  try {
    body = parseErrorBody(await response.text());
  } catch {
    body = null;
  }
  if (classifyCredit(response.status, body) === "no_credit")
    return result("no_credit", `Your ${provider.name} account has no credit.`, warnings);
  if (response.status === 401 || response.status === 403)
    return result(
      "invalid",
      `${provider.name} rejected this key. Check that you copied all of it.`,
      warnings,
    );
  if (response.status === 429)
    return result(
      "valid",
      `${provider.name} accepted this key but is rate limiting it right now.`,
      warnings,
    );
  if (response.status >= 500)
    return result(
      "unreachable",
      `${provider.name} did not answer. Try again in a minute.`,
      warnings,
    );
  if (!response.ok)
    return result(
      "invalid",
      `${provider.name} refused the check (HTTP ${String(response.status)}). Check the fields.`,
      warnings,
    );
  return interpretBody(provider, body, warnings);
}
