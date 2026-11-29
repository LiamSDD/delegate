import { createHmac } from "node:crypto";

import { createDbProjectDataStore } from "@delegate/db/studio-data";
import { loadProviderCatalog, type CatalogProvider } from "@delegate/runtime";
import { classifyAddress, type ResolveDns } from "@delegate/runtime/security";
import { createPinnedFetch, systemResolveDns } from "@delegate/runtime/server";
import {
  DATA_ENV,
  INTEGRATION_CATALOGUE,
  PROJECT_DATA_LIMITS,
  IntegrationKindSchema,
  type IntegrationKind,
} from "@delegate/studio";
import { z } from "zod";

import type { ApiDeps } from "../../api";
import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";
import { assertPublicHost, validateWebhookUrl, WebhookUrlError } from "../../webhooks/url";
import { boxFromEnvironment } from "../../webhooks/runtime";
import { guardStudio, studioSession } from "../http";
import { connectedGithubLogin } from "../store";
import { dataError, NO_STORE, readBody, refusalResponse } from "./http";
import { sealSecrets, secretContext } from "./secrets";

type Env = Record<string, string | undefined>;

export const GITHUB_CONNECT_PATH = "/api/github/connect" as const;
const TEST_TIMEOUT_MS = 8_000;
const READ_LIMIT = 65_536;
const USER_AGENT = "Delegate-Integration-Check/1.0";

export interface IntegrationParts {
  box: () => SecretBox | null;
  fetch: typeof fetch;
  resolveDns: ResolveDns;
  githubLogin: (
    app: AppDatabase,
    session: Parameters<typeof connectedGithubLogin>[1],
  ) => Promise<string | undefined>;
}

let pinned: typeof fetch | null = null;

export const DEFAULT_INTEGRATION_PARTS: IntegrationParts = {
  box: boxFromEnvironment,
  fetch: (input, init) => {
    pinned ??= createPinnedFetch(systemResolveDns);
    return pinned(input, init);
  },
  resolveDns: systemResolveDns,
  githubLogin: connectedGithubLogin,
};

export interface ModelProviderOption {
  id: string;
  name: string;
  baseUrl: string | null;
  docsUrl: string;
}

function plainProvider(provider: CatalogProvider): boolean {
  return (
    (provider.adapter === "openai-compatible" ||
      provider.adapter === "openai-responses" ||
      provider.adapter === "anthropic") &&
    provider.auth === "bearer" &&
    provider.fields.some((field) => field.name === "apiKey") &&
    provider.fields.every(
      (field) => field.name === "apiKey" || field.name === "baseUrl" || !field.required,
    )
  );
}

export function modelProviders(): ModelProviderOption[] {
  return loadProviderCatalog()
    .providers.filter(plainProvider)
    .filter(
      (provider) =>
        provider.baseUrl === "{baseUrl}" || /^https:\/\/[^{}\s]+$/.test(provider.baseUrl),
    )
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl === "{baseUrl}" ? null : provider.baseUrl,
      docsUrl: provider.docsUrl,
    }));
}

function providerFor(id: string): CatalogProvider | null {
  return (
    loadProviderCatalog().providers.find(
      (provider) => provider.id === id && plainProvider(provider),
    ) ?? null
  );
}

export function integrationCatalogueView() {
  return Object.values(INTEGRATION_CATALOGUE).map((definition) => ({
    kind: definition.kind,
    name: definition.name,
    summary: definition.summary,
    docsUrl: definition.docsUrl,
    testLabel: definition.testLabel,
    fields: definition.fields.map((field) => ({
      env: field.env,
      label: field.label,
      secret: field.secret,
      required: field.required,
      help: field.help,
      ...(field.pattern === undefined ? {} : { pattern: field.pattern.source }),
    })),
  }));
}

const ConnectSchema = z.strictObject({
  kind: IntegrationKindSchema,
  provider: z
    .string()
    .regex(/^[a-z0-9-]{2,40}$/)
    .optional(),
  values: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), z.string().max(4_096)).default({}),
});
const TestSchema = z.strictObject({ kind: IntegrationKindSchema });
const SecretSchema = z.strictObject({
  name: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, {
    error: "Use capitals, digits and underscores, starting with a letter",
  }),
  value: z.string().min(1).max(PROJECT_DATA_LIMITS.secretBytes),
});
const RESERVED_SECRET_NAMES = new Set([
  "NODE_ENV",
  "PORT",
  "VERCEL",
  "VERCEL_URL",
  DATA_ENV.url,
  DATA_ENV.key,
]);

export interface IntegrationTestOutcome {
  ok: boolean;
  detail: string;
}

type Prepared =
  | { ok: true; values: Record<string, string>; settings: Record<string, string> }
  | { ok: false; issues: string[] };

export function prepareIntegration(
  input: z.infer<typeof ConnectSchema>,
  githubLogin: string | undefined,
): Prepared {
  const definition = INTEGRATION_CATALOGUE[input.kind];
  const issues: string[] = [];
  const values: Record<string, string> = {};
  const settings: Record<string, string> = {};
  if (input.kind === "github") {
    if (githubLogin === undefined)
      return {
        ok: false,
        issues: ["Connect GitHub first; Delegate uses that connection for pull requests."],
      };
    return { ok: true, values: {}, settings: { login: githubLogin } };
  }
  const allowed = new Set(definition.fields.map((field) => field.env));
  for (const name of Object.keys(input.values))
    if (!allowed.has(name)) issues.push(`${name}: ${definition.name} does not use this variable`);
  let given = { ...input.values };
  if (input.kind === "model") {
    const provider = input.provider === undefined ? null : providerFor(input.provider);
    if (provider === null) return { ok: false, issues: ["Choose a provider from the list."] };
    const baseUrl =
      provider.baseUrl === "{baseUrl}" ? (given.AI_BASE_URL ?? "").trim() : provider.baseUrl;
    given = { ...given, AI_BASE_URL: baseUrl, AI_PROVIDER: provider.id };
    try {
      validateWebhookUrl(baseUrl);
    } catch (error) {
      if (!(error instanceof WebhookUrlError)) throw error;
      issues.push(`AI_BASE_URL: ${error.message.replace("The webhook URL", "The address")}`);
    }
    settings.provider = provider.name;
  }
  for (const field of definition.fields) {
    const value = (given[field.env] ?? "").trim();
    if (value === "") {
      if (field.required) issues.push(`${field.env}: ${field.label} is required`);
      continue;
    }
    if (field.pattern !== undefined && !field.pattern.test(value)) {
      issues.push(`${field.env}: ${field.help}`);
      continue;
    }
    values[field.env] = value;
    if (!field.secret) settings[field.env] = value;
  }
  if (input.kind === "webhook" && values.WEBHOOK_URL !== undefined) {
    try {
      validateWebhookUrl(values.WEBHOOK_URL);
    } catch (error) {
      if (!(error instanceof WebhookUrlError)) throw error;
      issues.push(`WEBHOOK_URL: ${error.message.replace("The webhook URL", "The address")}`);
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, values, settings };
}

async function readCapped(response: Response): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < READ_LIMIT) {
      const chunk = await reader.read();
      if (chunk.done) break;
      chunks.push(chunk.value);
      total += chunk.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, READ_LIMIT));
}

export type GuardedFetch = (
  url: string,
  init: RequestInit,
) => Promise<{ status: number; text: string } | { blocked: string }>;

export function guardedFetch(parts: Pick<IntegrationParts, "fetch" | "resolveDns">): GuardedFetch {
  return async (raw, init) => {
    let url: URL;
    try {
      url = validateWebhookUrl(raw);
      await assertPublicHost(url, parts.resolveDns);
    } catch (error) {
      if (error instanceof WebhookUrlError)
        return { blocked: error.message.replace("The webhook URL", "The address") };
      throw error;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, TEST_TIMEOUT_MS);
    try {
      const response = await parts.fetch(url.href, {
        ...init,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          ...(init.headers as Record<string, string> | undefined),
        },
      });
      return { status: response.status, text: await readCapped(response) };
    } catch {
      return {
        blocked: controller.signal.aborted
          ? "The service did not answer within 8 seconds."
          : "The service could not be reached.",
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

function listLength(text: string, key: string): number | null {
  try {
    const parsed = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
    const list = parsed[key];
    return Array.isArray(list) ? list.length : null;
  } catch {
    return null;
  }
}

function refused(service: string, status: number): IntegrationTestOutcome {
  if (status === 401 || status === 403)
    return { ok: false, detail: `${service} refused the key (HTTP ${String(status)}).` };
  if (status === 404)
    return {
      ok: false,
      detail: `${service} answered 404: the address is wrong or the webhook was deleted.`,
    };
  if (status === 429)
    return {
      ok: false,
      detail: `${service} is rate limiting this key (HTTP 429); try again in a minute.`,
    };
  return { ok: false, detail: `${service} answered HTTP ${String(status)}.` };
}

export async function testIntegration(
  kind: IntegrationKind,
  env: Readonly<Record<string, string>>,
  settings: Readonly<Record<string, string>>,
  parts: Pick<IntegrationParts, "fetch" | "resolveDns">,
  projectId: string,
): Promise<IntegrationTestOutcome> {
  const call = guardedFetch(parts);
  const missing = (name: string): IntegrationTestOutcome => ({
    ok: false,
    detail: `${name} is not saved for this project.`,
  });
  const json = { "Content-Type": "application/json" };
  switch (kind) {
    case "stripe": {
      const key = env.STRIPE_SECRET_KEY;
      if (key === undefined) return missing("STRIPE_SECRET_KEY");
      const result = await call("https://api.stripe.com/v1/balance", {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
      });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 200) return refused("Stripe", result.status);
      const currencies = listLength(result.text, "available");
      return {
        ok: true,
        detail: `Stripe accepted the test key; the balance lists ${String(currencies ?? 0)} currencies.`,
      };
    }
    case "resend": {
      const key = env.RESEND_API_KEY;
      if (key === undefined) return missing("RESEND_API_KEY");
      const result = await call("https://api.resend.com/domains", {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
      });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 200) return refused("Resend", result.status);
      return {
        ok: true,
        detail: `Resend accepted the key; it lists ${String(listLength(result.text, "data") ?? 0)} domains.`,
      };
    }
    case "model": {
      const key = env.AI_API_KEY;
      const baseUrl = env.AI_BASE_URL;
      const provider = providerFor(env.AI_PROVIDER ?? "");
      if (key === undefined || baseUrl === undefined || provider === null)
        return missing("AI_API_KEY");
      const path = provider.validation.kind === "none" ? "/models" : provider.validation.path;
      const url = path.startsWith("https://") ? path : `${baseUrl.replace(/\/$/, "")}${path}`;
      const headers: Record<string, string> =
        provider.adapter === "anthropic"
          ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
          : { Authorization: `Bearer ${key}` };
      const result = await call(url, { method: "GET", headers });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 200) return refused(provider.name, result.status);
      const models = listLength(result.text, "data");
      return {
        ok: true,
        detail:
          models === null
            ? `${provider.name} accepted the key.`
            : `${provider.name} accepted the key; ${String(models)} models are available.`,
      };
    }
    case "github": {
      const login = settings.login;
      if (login === undefined || !/^[A-Za-z0-9-]{1,39}$/.test(login))
        return { ok: false, detail: "No GitHub account is linked." };
      const result = await call(`https://api.github.com/users/${login}`, {
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
      });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 200) return refused("GitHub", result.status);
      return {
        ok: true,
        detail: `GitHub knows the account @${login}; pull requests go through your existing connection.`,
      };
    }
    case "slack": {
      const url = env.SLACK_WEBHOOK_URL;
      if (url === undefined) return missing("SLACK_WEBHOOK_URL");
      const result = await call(url, {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          text: "Test message from Delegate Studio: this project's Slack integration works.",
        }),
      });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 200) return refused("Slack", result.status);
      return { ok: true, detail: "Slack accepted the test message; check the channel." };
    }
    case "discord": {
      const url = env.DISCORD_WEBHOOK_URL;
      if (url === undefined) return missing("DISCORD_WEBHOOK_URL");
      const result = await call(url, {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          content: "Test message from Delegate Studio: this project's Discord integration works.",
        }),
      });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status !== 204 && result.status !== 200) return refused("Discord", result.status);
      return { ok: true, detail: "Discord accepted the test message; check the channel." };
    }
    case "webhook": {
      const url = env.WEBHOOK_URL;
      if (url === undefined) return missing("WEBHOOK_URL");
      const body = JSON.stringify({
        type: "delegate.test",
        projectId,
        sentAt: new Date().toISOString(),
      });
      const signature =
        env.WEBHOOK_SECRET === undefined
          ? {}
          : {
              "X-Delegate-Signature": `sha256=${createHmac("sha256", env.WEBHOOK_SECRET).update(body).digest("hex")}`,
            };
      const result = await call(url, { method: "POST", headers: { ...json, ...signature }, body });
      if ("blocked" in result) return { ok: false, detail: result.blocked };
      if (result.status < 200 || result.status >= 300)
        return refused("The endpoint", result.status);
      return {
        ok: true,
        detail: `The endpoint accepted the test event (HTTP ${String(result.status)}).`,
      };
    }
    case "postgres": {
      const raw = env.DATABASE_URL;
      if (raw === undefined) return missing("DATABASE_URL");
      let host: string;
      try {
        host = new URL(raw).hostname.toLowerCase();
      } catch {
        return { ok: false, detail: "The connection string is not a valid URL." };
      }
      if (host.endsWith(".neon.tech")) {
        const result = await call(`https://${host}/sql`, {
          method: "POST",
          headers: { ...json, "Neon-Connection-String": raw, "Neon-Array-Mode": "true" },
          body: JSON.stringify({ query: "select 1", params: [] }),
        });
        if ("blocked" in result) return { ok: false, detail: result.blocked };
        if (result.status !== 200) return refused("Neon", result.status);
        return { ok: true, detail: "Neon signed in with the connection string and ran select 1." };
      }
      const addresses = await parts.resolveDns(host).catch((): string[] => []);
      if (addresses.length === 0) return { ok: false, detail: `${host} does not resolve.` };
      if (addresses.some((address) => !classifyAddress(address).allowed))
        return {
          ok: false,
          detail: `${host} resolves to a private or internal address, which is not allowed.`,
        };
      return {
        ok: true,
        detail: `${host} resolves to a public address. Delegate checks a Neon login with a query; for other hosts the user name and password are checked when the app first connects.`,
      };
    }
  }
}

export async function serveIntegrations(
  request: Request,
  projectId: string,
  path: readonly string[],
  deps: ApiDeps,
  env: Env = process.env,
  parts: IntegrationParts = DEFAULT_INTEGRATION_PARTS,
): Promise<Response> {
  const off = guardStudio(env, "integrations");
  if (off !== null) return off;
  if (!z.uuid().safeParse(projectId).success)
    return dataError(404, "not_found", "There is no such project.");
  const method = request.method.toUpperCase();
  const auth = await studioSession(request, deps, { write: method !== "GET", tokens: false });
  if (auth instanceof Response) return auth;
  const headers = { ...NO_STORE, ...auth.headers };
  const store = createDbProjectDataStore(auth.app.db, { userId: auth.session.userId });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
  const [first, second] = path;

  if (method === "GET" && first === undefined) {
    const [integrations, secrets] = [
      await store.listIntegrations(projectId),
      await store.listSecrets(projectId),
    ];
    if (integrations === null || secrets === null)
      return dataError(404, "not_found", "There is no such project.", { headers });
    const login = await parts.githubLogin(auth.app, auth.session);
    return json({
      catalogue: integrationCatalogueView(),
      providers: modelProviders(),
      integrations,
      secrets,
      github: { login: login ?? null, connectPath: GITHUB_CONNECT_PATH },
      encryption: parts.box() !== null,
    });
  }

  if (method === "POST" && first === undefined) {
    const body = await readBody(request, ConnectSchema, 32_768, headers);
    if (!body.ok) return body.response;
    const prepared = prepareIntegration(
      body.value,
      await parts.githubLogin(auth.app, auth.session),
    );
    if (!prepared.ok)
      return dataError(400, "invalid", "Some values are not valid.", {
        issues: prepared.issues,
        headers,
      });
    const box = parts.box();
    if (box === null && Object.keys(prepared.values).length > 0)
      return dataError(
        503,
        "encryption_unavailable",
        "Keys cannot be saved because DELEGATE_ENCRYPTION_KEY is not set on this deployment.",
        { headers },
      );
    const names = Object.keys(prepared.values);
    const previous =
      (await store.listSecrets(projectId))?.filter(
        (secret) => secret.integration === body.value.kind,
      ) ?? [];
    const stale = previous.map((secret) => secret.name).filter((name) => !names.includes(name));
    if (box !== null && names.length > 0) {
      const saved = await store.putSecrets(
        projectId,
        sealSecrets(box, projectId, prepared.values, body.value.kind),
      );
      if (!saved.ok) return refusalResponse(saved, headers);
    }
    if (stale.length > 0) await store.deleteSecrets(projectId, stale);
    const integration = await store.putIntegration(projectId, {
      kind: body.value.kind,
      settings: prepared.settings,
      envNames: names,
    });
    return integration.ok
      ? json({ integration: integration.value }, 201)
      : refusalResponse(integration, headers);
  }

  if (method === "POST" && first === "test") {
    const body = await readBody(request, TestSchema, 1_024, headers);
    if (!body.ok) return body.response;
    const integration = (await store.listIntegrations(projectId))?.find(
      (entry) => entry.kind === body.value.kind,
    );
    if (integration === undefined)
      return dataError(404, "not_connected", "That integration is not connected.", { headers });
    const box = parts.box();
    const sealed = (await store.sealedSecrets(projectId)).filter(
      (secret) => secret.integration === body.value.kind,
    );
    if (box === null && sealed.length > 0)
      return dataError(
        503,
        "encryption_unavailable",
        "The saved keys cannot be opened because DELEGATE_ENCRYPTION_KEY is not set.",
        { headers },
      );
    const opened = Object.fromEntries(
      sealed.map((secret) => [
        secret.name,
        box === null ? "" : box.open(secret.ciphertext, secretContext(projectId, secret.name)),
      ]),
    );
    const outcome = await testIntegration(
      body.value.kind,
      opened,
      integration.settings,
      parts,
      projectId,
    );
    await store.recordTest(projectId, body.value.kind, outcome);
    return json({ kind: body.value.kind, ...outcome });
  }

  if (method === "POST" && first === "secrets" && second === undefined) {
    const body = await readBody(
      request,
      SecretSchema,
      PROJECT_DATA_LIMITS.secretBytes * 2,
      headers,
    );
    if (!body.ok) return body.response;
    if (RESERVED_SECRET_NAMES.has(body.value.name))
      return dataError(400, "invalid", `${body.value.name} is set by Delegate or the platform.`, {
        headers,
      });
    const box = parts.box();
    if (box === null)
      return dataError(
        503,
        "encryption_unavailable",
        "Variables cannot be saved because DELEGATE_ENCRYPTION_KEY is not set on this deployment.",
        { headers },
      );
    const saved = await store.putSecrets(
      projectId,
      sealSecrets(box, projectId, { [body.value.name]: body.value.value }, null),
    );
    if (!saved.ok) return refusalResponse(saved, headers);
    return json({ secrets: await store.listSecrets(projectId) }, 201);
  }

  if (method === "DELETE" && first === "secrets" && second !== undefined) {
    const removed = await store.deleteSecrets(projectId, [second]);
    if (!removed.ok) return refusalResponse(removed, headers);
    if (removed.value.length === 0)
      return dataError(404, "not_found", "There is no such variable.", { headers });
    return json({ secrets: await store.listSecrets(projectId) });
  }

  if (method === "DELETE" && first !== undefined && second === undefined) {
    const kind = IntegrationKindSchema.safeParse(first);
    if (!kind.success)
      return dataError(404, "not_found", "There is no such integration.", { headers });
    const removed = await store.deleteIntegration(projectId, kind.data);
    return removed.ok ? json({ disconnected: kind.data }) : refusalResponse(removed, headers);
  }

  return dataError(405, "method_not_allowed", "Use GET, POST or DELETE.", { headers });
}
