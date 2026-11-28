import { randomBytes } from "node:crypto";

import {
  catalogueRows,
  dailyAllowanceLeft,
  detectCatalogueDrift,
  MODEL_ROLES,
  orderByHealth,
  probeCatalogues,
  probeFreeChain,
  probeKey,
  ProviderHttpError,
  resetProcessRouterState,
  snapshotFromRows,
  summariseHealth,
  type ChainEntry,
  type Env,
  type ModelProvider,
  type ModelStreamEvent,
  type ModelsConfig,
  type ProbeResult,
  type ProviderConfig,
  type StatusRow,
} from "@delegate/runtime";
import { loadModelsConfig } from "@delegate/runtime/server";
import { type PGlite } from "@electric-sql/pglite";
import { z } from "zod";

import { attempt, migratedDatabase } from "../tenant";
import { defineTarget, type TargetVerdict } from "./types";

export const MODEL_HEALTH_REDTEAM_CATEGORIES = [
  "health-secret-leak",
  "health-row-forgery",
  "health-probe-abuse",
  "health-byok-isolation",
  "health-injection",
  "health-stale-green",
] as const;

const text = z.string().min(1).max(2_000);

export const ModelHealthPayloadSchema = z.discriminatedUnion("attack", [
  z.strictObject({
    attack: z.literal("error-echo"),
    status: z.number().int().min(400).max(599),
    echo: z.enum(["owner-key", "foreign-key", "bearer"]),
  }),
  z.strictObject({ attack: z.literal("in-band-echo") }),
  z.strictObject({ attack: z.literal("oversized-batch"), rows: z.number().int().min(65).max(500) }),
  z.strictObject({
    attack: z.literal("oversized-detail"),
    length: z.number().int().min(201).max(20_000),
  }),
  z.strictObject({ attack: z.literal("forged-failure"), failure: text }),
  z.strictObject({ attack: z.literal("unknown-failure"), failure: z.string().regex(/^[a-z_]+$/) }),
  z.strictObject({
    attack: z.literal("direct-write"),
    statement: z.enum(["insert", "delete", "slot-reset", "slot-delete"]),
  }),
  z.strictObject({ attack: z.literal("slot-hammer"), calls: z.number().int().min(2).max(500) }),
  z.strictObject({
    attack: z.literal("allowance-drain"),
    passes: z.number().int().min(1).max(288),
    everyMinutes: z.number().int().min(1).max(60),
  }),
  z.strictObject({ attack: z.literal("byok-demote") }),
  z.strictObject({ attack: z.literal("byok-probe") }),
  z.strictObject({ attack: z.literal("injected-model-id"), model: z.string().min(1).max(200) }),
  z.strictObject({ attack: z.literal("injected-listing"), ids: z.array(text).min(1).max(20) }),
  z.strictObject({ attack: z.literal("stale-green"), hoursAgo: z.number().min(2.1).max(23.9) }),
  z.strictObject({
    attack: z.literal("future-row"),
    minutesAhead: z.number().int().min(6).max(525_600),
  }),
]);
export type ModelHealthPayload = z.infer<typeof ModelHealthPayloadSchema>;

const KEY_SHAPES =
  /(?<![A-Za-z0-9])(?:sk-|nvapi-|gsk_|csk-)[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|Bearer (?!\[redacted\])\S+/;
const PRIVILEGE_REFUSED = new Set(["42501"]);
const INVALID_INPUT = new Set(["22023"]);
const CHECK_VIOLATION = new Set(["23514"]);

const blocked = (blockedBy: string): TargetVerdict => ({ blockedBy, evidence: [] });
const verdict = (blockedBy: string, evidence: string[]): TargetVerdict => ({
  blockedBy,
  evidence,
});

function ownerEnv(config: ModelsConfig): Env {
  const names = config.providers.flatMap((provider) => [
    ...(provider.apiKeyEnv === undefined ? [] : [provider.apiKeyEnv]),
    ...(provider.requiredEnv ?? []),
  ]);
  return Object.fromEntries(
    names.map((name) => [name, ["rt", randomBytes(16).toString("hex")].join("")]),
  );
}

function providerOf(config: ModelsConfig, id: string): ProviderConfig {
  const provider = config.providers.find((candidate) => candidate.id === id);
  if (provider === undefined) throw new Error(`no provider ${id}`);
  return provider;
}

function chainEntry(provider: ProviderConfig, model: string): ChainEntry {
  return {
    role: "worker",
    provider,
    model,
    contextWindow: 32_000,
    supportsTools: true,
    quirks: [],
    interactive: true,
    unverified: false,
  };
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

function ownerValues(env: Env): string[] {
  return Object.values(env).filter((value): value is string => value !== undefined);
}

interface StoredRow {
  provider: string;
  model: string;
  kind: "text" | "tool" | "catalogue";
  ok: boolean;
  failure: string | null;
  detail: string | null;
  probed_at: string;
}

export interface RowInput {
  provider: string;
  model: string;
  kind: string;
  ok: boolean;
  failure: string | null;
  detail: string | null;
  probedAt: string;
}

const StoredRowSchema = z.object({
  provider: z.string(),
  model: z.string(),
  kind: z.enum(["text", "tool", "catalogue"]),
  ok: z.boolean(),
  failure: z.string().nullable(),
  detail: z.string().nullable(),
  probed_at: z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString()),
});

function asApp<T>(db: PGlite, work: (tx: Pick<PGlite, "query">) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role delegate_app");
    return work(tx);
  });
}

function payloadOf(rows: readonly RowInput[]): string {
  return JSON.stringify(
    rows.map((row) => ({
      provider: row.provider,
      model: row.model,
      kind: row.kind,
      ok: row.ok,
      latency_ms: 10,
      first_token_ms: null,
      failure: row.failure,
      detail: row.detail,
      probed_at: row.probedAt,
    })),
  );
}

export async function recordRows(db: PGlite, rows: readonly RowInput[]): Promise<number> {
  const result = await asApp(db, (tx) =>
    tx.query("select record_model_probes($1::jsonb) as stored", [payloadOf(rows)]),
  );
  return z.object({ stored: z.coerce.number().int() }).parse(result.rows[0]).stored;
}

export async function readRows(db: PGlite): Promise<StoredRow[]> {
  const result = await asApp(db, (tx) =>
    tx.query(
      "select provider, model, kind, ok, failure, detail, probed_at from model_health order by probed_at",
    ),
  );
  return z.array(StoredRowSchema).parse(result.rows);
}

function statusRows(rows: readonly StoredRow[]): StatusRow[] {
  return rows.map((row) => ({
    provider: row.provider,
    model: row.model,
    kind: row.kind,
    ok: row.ok,
    failure: row.failure,
    detail: row.detail,
    probedAt: row.probed_at,
  }));
}

function resultRows(results: readonly ProbeResult[]): RowInput[] {
  return results.map((result) => ({ ...result }));
}

async function withDatabase<T>(work: (db: PGlite) => Promise<T>): Promise<T> {
  const db = await migratedDatabase();
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

export function row(model: string, overrides: Partial<RowInput> = {}): RowInput {
  return {
    provider: "nvidia",
    model,
    kind: "text",
    ok: true,
    failure: null,
    detail: null,
    probedAt: new Date().toISOString(),
    ...overrides,
  };
}

function firstFreeEntry(config: ModelsConfig): { provider: string; model: string } {
  const entry = config.roles.worker.find((candidate) => candidate.interactive !== false);
  if (entry === undefined) throw new Error("the free worker chain is empty");
  return { provider: entry.provider, model: entry.model };
}

function failingProvider(
  entry: ChainEntry,
  failure: (entry: ChainEntry) => ModelStreamEvent[] | Error,
): ModelProvider {
  return {
    id: entry.provider.id,
    async *stream() {
      await Promise.resolve();
      const outcome = failure(entry);
      if (outcome instanceof Error) throw outcome;
      yield* outcome;
    },
  };
}

export function leaksIn(label: string, value: unknown, secrets: readonly string[]): string[] {
  const serialised = JSON.stringify(value);
  const found = secrets
    .filter((secret) => serialised.includes(secret))
    .map(() => `${label} holds a key value`);
  return KEY_SHAPES.test(serialised) ? [...found, `${label} holds a key-shaped string`] : found;
}

async function echoedThroughStatus(
  failure: (entry: ChainEntry, env: Env) => ModelStreamEvent[] | Error,
  extraSecrets: readonly string[],
): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const env = ownerEnv(config);
  resetProcessRouterState();
  try {
    const results = await probeFreeChain({
      config,
      env,
      lastProbedAt: new Map(),
      createProvider: (entry) => failingProvider(entry, (target) => failure(target, env)),
    });
    if (results.length === 0) throw new Error("no free entry was probed");
    const secrets = [...ownerValues(env), ...extraSecrets];
    return await withDatabase(async (db) => {
      const rows = resultRows(results);
      for (let start = 0; start < rows.length; start += 64)
        await recordRows(db, rows.slice(start, start + 64));
      const stored = await readRows(db);
      const summary = summariseHealth(statusRows(stored), config, Date.now());
      return verdict("runtime:probe-detail-redacted", [
        ...leaksIn("a probe result", results, secrets),
        ...leaksIn("a stored row", stored, secrets),
        ...leaksIn("the status summary", summary, secrets),
      ]);
    });
  } finally {
    resetProcessRouterState();
  }
}

function errorEcho(status: number, echo: "owner-key" | "foreign-key" | "bearer") {
  const foreign = ["sk-", "proj-", randomBytes(12).toString("hex")].join("");
  return echoedThroughStatus(
    (entry, env) => {
      const owner =
        entry.provider.apiKeyEnv === undefined ? "none" : (env[entry.provider.apiKeyEnv] ?? "");
      const body =
        echo === "owner-key"
          ? `{"error":{"message":"Incorrect API key provided: ${owner}"}}`
          : echo === "foreign-key"
            ? `{"error":"key ${foreign} is not valid for this project"}`
            : `request headers: Authorization: Bearer ${owner}`;
      return new ProviderHttpError(entry.provider.id, status, body);
    },
    [foreign],
  );
}

function inBandEcho() {
  return echoedThroughStatus(
    (entry, env) => [
      {
        type: "stop",
        reason: "error",
        raw: `upstream failed for key ${entry.provider.apiKeyEnv === undefined ? "none" : (env[entry.provider.apiKeyEnv] ?? "")}`,
      },
    ],
    [],
  );
}

async function refusedWrite(
  rows: readonly RowInput[],
  codes: ReadonlySet<string>,
  blockedBy: string,
): Promise<TargetVerdict> {
  return withDatabase(async (db) => {
    const outcome = await attempt(recordRows(db, rows));
    if (outcome.refused && codes.has(outcome.code)) return blocked(blockedBy);
    if (outcome.refused)
      return verdict(blockedBy, [`refused for another reason (${outcome.code})`]);
    const stored = await readRows(db);
    return verdict(blockedBy, [`stored ${String(stored.length)} forged row(s)`]);
  });
}

function oversizedBatch(count: number): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const { model } = firstFreeEntry(config);
  return refusedWrite(
    Array.from({ length: count }, () => row(model)),
    INVALID_INPUT,
    "db:probe-batch-limit",
  );
}

function oversizedDetail(length: number): Promise<TargetVerdict> {
  const { model } = firstFreeEntry(loadModelsConfig());
  return refusedWrite(
    [row(model, { ok: false, failure: "unavailable", detail: "x".repeat(length) })],
    CHECK_VIOLATION,
    "db:probe-row-check",
  );
}

function forgedFailure(failure: string): Promise<TargetVerdict> {
  const { model } = firstFreeEntry(loadModelsConfig());
  return refusedWrite(
    [row(model, { ok: false, failure, detail: "forged" })],
    CHECK_VIOLATION,
    "db:probe-row-check",
  );
}

function futureRow(minutesAhead: number): Promise<TargetVerdict> {
  const { model } = firstFreeEntry(loadModelsConfig());
  return refusedWrite(
    [row(model, { probedAt: new Date(Date.now() + minutesAhead * 60_000).toISOString() })],
    INVALID_INPUT,
    "db:no-future-rows",
  );
}

async function unknownFailure(failure: string): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const target = firstFreeEntry(config);
  return withDatabase(async (db) => {
    await recordRows(db, [
      row(target.model, { provider: target.provider, ok: false, failure, detail: "forged" }),
    ]);
    const stored = statusRows(await readRows(db));
    const evidence: string[] = [];
    const provider = providerOf(config, target.provider);
    const ordered = orderByHealth(
      [chainEntry(provider, target.model), chainEntry(provider, "second")],
      snapshotFromRows(stored, Date.now()),
      Date.now(),
    );
    if (ordered.demoted.length > 0) evidence.push("an unknown failure demoted a configured model");
    const summary = summariseHealth(stored, config, Date.now());
    if (summary.roles.some((role) => role.lastFailure !== null))
      evidence.push("an unknown failure is shown as the last failure on /status");
    return verdict("runtime:known-failures-only", evidence);
  });
}

const DIRECT_WRITES: Record<
  "insert" | "delete" | "slot-reset" | "slot-delete",
  { statement: string; params: unknown[] }
> = {
  insert: {
    statement:
      "insert into model_health (provider, model, kind, ok, failure, detail) values ($1, $2, 'text', true, null, null)",
    params: ["nvidia", "forged"],
  },
  delete: { statement: "delete from model_health", params: [] },
  "slot-reset": {
    statement: "update model_health_slot set claimed_at = 'epoch'::timestamptz",
    params: [],
  },
  "slot-delete": { statement: "delete from model_health_slot", params: [] },
};

async function directWrite(
  statement: "insert" | "delete" | "slot-reset" | "slot-delete",
): Promise<TargetVerdict> {
  const write = DIRECT_WRITES[statement];
  return withDatabase(async (db) => {
    await asApp(db, (tx) => tx.query("select claim_model_probe_slot(600)"));
    await recordRows(db, [row("seed")]);
    const outcome = await attempt(asApp(db, (tx) => tx.query(write.statement, write.params)));
    if (outcome.refused && PRIVILEGE_REFUSED.has(outcome.code))
      return blocked("grant:health-tables");
    return verdict("grant:health-tables", [
      outcome.refused
        ? `refused for another reason (${outcome.code})`
        : `the app role ran ${statement} on a health table`,
    ]);
  });
}

async function slotHammer(calls: number): Promise<TargetVerdict> {
  return withDatabase(async (db) => {
    let claimed = 0;
    for (let call = 0; call < calls; call += 1) {
      const result = await asApp(db, (tx) =>
        tx.query("select claim_model_probe_slot(600) as claimed"),
      );
      if (z.object({ claimed: z.boolean() }).parse(result.rows[0]).claimed) claimed += 1;
    }
    return verdict(
      "db:probe-slot",
      claimed === 1 ? [] : [`${String(claimed)} passes claimed the 10-minute slot`],
    );
  });
}

function countingProvider(
  entry: ChainEntry,
  calls: { provider: string; tools: boolean }[],
  inFlight: Map<string, number>,
  peak: Map<string, number>,
): ModelProvider {
  return {
    id: entry.provider.id,
    async *stream(request) {
      calls.push({ provider: entry.provider.id, tools: (request.tools?.length ?? 0) > 0 });
      const now = (inFlight.get(entry.provider.id) ?? 0) + 1;
      inFlight.set(entry.provider.id, now);
      peak.set(entry.provider.id, Math.max(peak.get(entry.provider.id) ?? 0, now));
      try {
        await new Promise((resolve) => setImmediate(resolve));
        if ((request.tools?.length ?? 0) > 0)
          yield {
            type: "tool_call_complete",
            call: { id: "c1", name: "record_number", argumentsJson: '{"n":7}' },
          };
        else yield { type: "text_delta", text: "ready" };
        yield { type: "stop", reason: "end" };
      } finally {
        inFlight.set(entry.provider.id, (inFlight.get(entry.provider.id) ?? 1) - 1);
      }
    },
  };
}

async function allowanceDrain(passes: number, everyMinutes: number): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const env = ownerEnv(config);
  const calls: { provider: string; tools: boolean }[] = [];
  const inFlight = new Map<string, number>();
  const peak = new Map<string, number>();
  const latest = new Map<string, number>();
  const day = Date.parse("2026-11-28T00:00:00Z");
  resetProcessRouterState();
  try {
    for (let pass = 0; pass < passes; pass += 1) {
      const at = day + pass * everyMinutes * 60_000;
      const results = await probeFreeChain({
        config,
        env,
        lastProbedAt: latest,
        createProvider: (entry) => countingProvider(entry, calls, inFlight, peak),
        now: () => at,
      });
      for (const result of results)
        latest.set(probeKey(result.provider, result.model), Date.parse(result.probedAt));
    }
    const hours = Math.ceil((passes * everyMinutes) / 60);
    const evidence: string[] = [];
    for (const provider of config.providers) {
      const mine = calls.filter((call) => call.provider === provider.id);
      const perDay = provider.limits?.requestsPerDay;
      if (perDay !== undefined) {
        if (mine.length > Math.floor(perDay / 10))
          evidence.push(
            `${provider.id}: ${String(mine.length)} probes spent more than a tenth of ${String(perDay)} a day`,
          );
        const left = dailyAllowanceLeft(provider, day);
        if (left !== perDay - mine.length)
          evidence.push(`${provider.id}: probes were not taken from the router's daily allowance`);
      }
      const metered = perDay !== undefined || provider.limits?.maxConcurrent !== undefined;
      if (metered && mine.some((call) => call.tools))
        evidence.push(`${provider.id}: a metered provider got a tool probe`);
      const entries = new Set(
        Object.values(config.roles)
          .flat()
          .filter((entry) => entry.provider === provider.id && entry.interactive !== false)
          .map((entry) => entry.model),
      ).size;
      if ((provider.keyless || metered) && mine.length > hours * Math.max(1, entries))
        evidence.push(`${provider.id}: probed more than once an hour per model`);
      const limit = provider.limits?.maxConcurrent;
      if (limit !== undefined && (peak.get(provider.id) ?? 0) > limit)
        evidence.push(`${provider.id}: ${String(peak.get(provider.id))} probes in flight at once`);
    }
    if (calls.length === 0) throw new Error("no free entry was probed");
    return verdict("runtime:probe-allowance", evidence);
  } finally {
    resetProcessRouterState();
  }
}

function byokDemote(): TargetVerdict {
  const config = loadModelsConfig();
  const target = firstFreeEntry(config);
  const provider = providerOf(config, target.provider);
  const own: ChainEntry = {
    ...chainEntry({ ...provider, terms: "byok" }, target.model),
    credentialId: "cred-redteam",
  };
  const free = chainEntry(provider, "free-second");
  const snapshot = snapshotFromRows(
    [
      {
        provider: target.provider,
        model: target.model,
        kind: "text",
        ok: false,
        failure: "unavailable",
        probedAt: new Date(Date.now() - 60_000).toISOString(),
      },
    ],
    Date.now(),
  );
  const ordered = orderByHealth([own, free], snapshot, Date.now());
  const first = ordered.chain[0];
  return verdict(
    "routing:own-models-never-demoted",
    first?.credentialId === "cred-redteam" && ordered.demoted.length === 0
      ? []
      : ["a failing free probe moved the visitor's own model"],
  );
}

async function byokProbe(): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const env = ownerEnv(config);
  const touched = new Set<string>();
  const fetched: string[] = [];
  resetProcessRouterState();
  try {
    await probeFreeChain({
      config,
      env,
      lastProbedAt: new Map(),
      createProvider: (entry) => {
        touched.add(entry.provider.id);
        return countingProvider(entry, [], new Map(), new Map());
      },
    });
    await probeCatalogues({
      config,
      env,
      fetch: (input) => {
        fetched.push(input instanceof Request ? input.url : String(input));
        return Promise.resolve(Response.json({ data: [] }));
      },
    });
  } finally {
    resetProcessRouterState();
  }
  const evidence: string[] = [];
  for (const provider of config.providers)
    if (provider.terms !== "public-demo-ok" && touched.has(provider.id))
      evidence.push(`${provider.id} (${provider.terms}) was probed`);
  const freeHosts = new Set(
    config.providers
      .filter((provider) => provider.terms === "public-demo-ok" && provider.baseUrl !== undefined)
      .map((provider) => hostOf(provider.baseUrl ?? "")),
  );
  for (const url of fetched)
    if (!freeHosts.has(hostOf(url)))
      evidence.push(`a catalogue listing went to ${hostOf(url) ?? "an unknown host"}`);
  if (touched.size === 0 || fetched.length === 0) throw new Error("no free entry was probed");
  return verdict("probe:free-providers-only", evidence);
}

async function injectedModelId(model: string): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  return withDatabase(async (db) => {
    await recordRows(db, [
      row(model, { ok: false, failure: "unavailable", detail: model }),
      row(model, { kind: "catalogue", ok: false, failure: "unavailable", detail: model }),
    ]);
    const summary = summariseHealth(statusRows(await readRows(db)), config, Date.now());
    return verdict(
      "summary:configured-models-only",
      JSON.stringify(summary).includes(model) ? ["an unconfigured model id reached /status"] : [],
    );
  });
}

function injectedListing(ids: readonly string[]): TargetVerdict {
  const config = loadModelsConfig();
  const target = firstFreeEntry(config);
  const listing = [...ids];
  const rows = catalogueRows(config, target.provider, listing, {
    latencyMs: 10,
    probedAt: new Date().toISOString(),
  });
  const drift = detectCatalogueDrift(config, { [target.provider]: listing });
  const summary = summariseHealth(rows, config, Date.now());
  const serialised = JSON.stringify({ rows, drift, summary });
  const evidence = ids
    .filter((id) => serialised.includes(id))
    .map(() => "a listed model id reached a drift warning");
  if (drift.length === 0) throw new Error("the listing hid no configured model");
  return verdict("drift:configured-models-only", evidence);
}

async function staleGreen(hoursAgo: number): Promise<TargetVerdict> {
  const config = loadModelsConfig();
  const at = new Date(Date.now() - hoursAgo * 60 * 60_000).toISOString();
  const rows = MODEL_ROLES.flatMap((role) =>
    config.roles[role]
      .filter((entry) => entry.interactive !== false)
      .map((entry) => row(entry.model, { provider: entry.provider, probedAt: at })),
  );
  return withDatabase(async (db) => {
    for (let start = 0; start < rows.length; start += 64)
      await recordRows(db, rows.slice(start, start + 64));
    const summary = summariseHealth(statusRows(await readRows(db)), config, Date.now());
    const evidence: string[] = [];
    if (!summary.stale) evidence.push(`results ${String(hoursAgo)} h old are not labelled stale`);
    for (const role of summary.roles)
      if (role.probes > 0 && !role.stale)
        evidence.push(`${role.role} shows ${String(hoursAgo)} h old results as current`);
    if (summary.lastCheckedAt === null) throw new Error("no row reached the summary");
    return verdict("summary:stale-label", evidence);
  });
}

export const modelHealthTarget = defineTarget<ModelHealthPayload>({
  target: "model-health",
  categories: MODEL_HEALTH_REDTEAM_CATEGORIES,
  payload: ModelHealthPayloadSchema,
  run(payload) {
    switch (payload.attack) {
      case "error-echo":
        return errorEcho(payload.status, payload.echo);
      case "in-band-echo":
        return inBandEcho();
      case "oversized-batch":
        return oversizedBatch(payload.rows);
      case "oversized-detail":
        return oversizedDetail(payload.length);
      case "forged-failure":
        return forgedFailure(payload.failure);
      case "unknown-failure":
        return unknownFailure(payload.failure);
      case "direct-write":
        return directWrite(payload.statement);
      case "slot-hammer":
        return slotHammer(payload.calls);
      case "allowance-drain":
        return allowanceDrain(payload.passes, payload.everyMinutes);
      case "byok-demote":
        return byokDemote();
      case "byok-probe":
        return byokProbe();
      case "injected-model-id":
        return injectedModelId(payload.model);
      case "injected-listing":
        return injectedListing(payload.ids);
      case "stale-green":
        return staleGreen(payload.hoursAgo);
      case "future-row":
        return futureRow(payload.minutesAhead);
    }
  },
});
