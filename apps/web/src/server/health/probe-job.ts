import modelsConfig from "@config/models.json";
import { claimProbeSlot, healthSince, recordProbes, type ProbeRow } from "@delegate/db/health";
import {
  parseModelsConfig,
  probeCatalogues,
  probeFreeChain,
  probeKey,
  redactSecrets,
  type ChainEntry,
  type Env,
  type ModelProvider,
  type ModelsConfig,
  type ProbeResult,
} from "@delegate/runtime";
import { createServerProvider } from "@delegate/runtime/server";
import { after } from "next/server";
import { z } from "zod";

import { isHealthEnabled } from "@/flags";

import type { ApiDeps } from "../api";
import { bearerMatches } from "../cron-auth";
import type { AppDatabase } from "../db";
import { sliceLeftMs } from "../invocation";

export const PROBE_WINDOW_SECONDS = 600;
export const PROBE_JOB_BUDGET_MS = 240_000;
export const AFTER_RUN_PROBE_BUDGET_MS = 90_000;
export const AFTER_RUN_MIN_MS = 30_000;
const PROBE_LOOKBACK_MS = 24 * 60 * 60_000;
const RECORD_BATCH = 64;
const PRIVATE_HEADERS = { "cache-control": "no-store" };

export const ProbeJobResultSchema = z.strictObject({
  status: z.enum(["ran", "skipped"]),
  probed: z.number().int().nonnegative(),
});
export type ProbeJobResult = z.infer<typeof ProbeJobResultSchema>;

export type ProbeJobDeps = Pick<ApiDeps, "app" | "now">;

export interface ProbeJobOptions {
  config?: ModelsConfig;
  createProvider?: (entry: ChainEntry) => ModelProvider;
  fetch?: typeof fetch;
  budgetMs?: number;
}

const SKIPPED: ProbeJobResult = { status: "skipped", probed: 0 };

function lastProbedAt(rows: readonly ProbeRow[]): Map<string, number> {
  const latest = new Map<string, number>();
  for (const row of rows) {
    if (row.kind === "catalogue") continue;
    const key = probeKey(row.provider, row.model);
    const at = Date.parse(row.probedAt);
    if (at > (latest.get(key) ?? Number.NEGATIVE_INFINITY)) latest.set(key, at);
  }
  return latest;
}

function toRow(result: ProbeResult): ProbeRow {
  return {
    provider: result.provider,
    model: result.model,
    kind: result.kind,
    ok: result.ok,
    latencyMs: result.latencyMs,
    firstTokenMs: result.firstTokenMs,
    failure: result.failure,
    detail: result.detail,
    probedAt: result.probedAt,
  };
}

function publicMessage(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : "unknown error").slice(0, 200);
}

export async function runProbeJob(
  deps: ProbeJobDeps,
  env: Env = process.env,
  options: ProbeJobOptions = {},
): Promise<ProbeJobResult> {
  if ((env.DATABASE_URL ?? "").trim() === "") return SKIPPED;
  const app = await deps.app();
  if (!(await claimProbeSlot(app.db, PROBE_WINDOW_SECONDS))) return SKIPPED;
  const clock = deps.now === undefined ? Date.now : () => (deps.now?.() ?? new Date()).getTime();
  const recent = await healthSince(app.db, new Date(clock() - PROBE_LOOKBACK_MS));
  const config = options.config ?? parseModelsConfig(modelsConfig);
  const signal = AbortSignal.timeout(options.budgetMs ?? PROBE_JOB_BUDGET_MS);
  const [results, catalogue] = await Promise.all([
    probeFreeChain({
      config,
      env,
      lastProbedAt: lastProbedAt(recent),
      createProvider: options.createProvider ?? ((entry) => createServerProvider(entry, env)),
      now: clock,
      signal,
    }),
    probeCatalogues({
      config,
      env,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      now: clock,
      signal,
    }),
  ]);
  const rows = [...results, ...catalogue].map(toRow);
  for (let start = 0; start < rows.length; start += RECORD_BATCH)
    await recordProbes(app.db, rows.slice(start, start + RECORD_BATCH));
  return { status: "ran", probed: results.length };
}

export async function maybeProbe(
  deps: ProbeJobDeps,
  env: Env = process.env,
  options: ProbeJobOptions = {},
): Promise<void> {
  try {
    await runProbeJob(deps, env, options);
  } catch (error: unknown) {
    console.error("model health probe failed", publicMessage(error));
  }
}

export interface ProbeAfterRunOptions {
  env?: Env;
  schedule?: (task: () => Promise<void>) => void;
  leftMs?: number;
  job?: ProbeJobOptions;
}

function scheduleAfterResponse(task: () => Promise<void>): void {
  after(task);
}

export function probeAfterRun(app: AppDatabase, options: ProbeAfterRunOptions = {}): boolean {
  const env = options.env ?? process.env;
  if (!isHealthEnabled(env, "probes")) return false;
  const left = options.leftMs ?? sliceLeftMs(Date.now());
  if (left < AFTER_RUN_MIN_MS) return false;
  const budgetMs = Math.min(AFTER_RUN_PROBE_BUDGET_MS, left);
  const schedule = options.schedule ?? scheduleAfterResponse;
  try {
    schedule(() =>
      maybeProbe({ app: () => Promise.resolve(app) }, env, { ...options.job, budgetMs }),
    );
    return true;
  } catch (error: unknown) {
    console.warn("model health probe not scheduled", publicMessage(error));
    return false;
  }
}

export async function handleModelHealth(
  request: Request,
  deps: ProbeJobDeps,
  env: Env = process.env,
  options: ProbeJobOptions = {},
): Promise<Response> {
  const secret = env.CRON_SECRET?.trim() ?? "";
  if (secret !== "" && !bearerMatches(request, secret))
    return Response.json(
      { error: { code: "not_authorised", message: "This check needs the cron credential." } },
      { status: 401, headers: PRIVATE_HEADERS },
    );
  if (!isHealthEnabled(env, "probes")) return Response.json(SKIPPED, { headers: PRIVATE_HEADERS });
  try {
    const result = ProbeJobResultSchema.parse(await runProbeJob(deps, env, options));
    return Response.json(result, { headers: PRIVATE_HEADERS });
  } catch (error: unknown) {
    console.error("model health check failed", publicMessage(error));
    return Response.json(
      { error: { code: "unavailable", message: "Busy right now, try again in a minute." } },
      { status: 503, headers: PRIVATE_HEADERS },
    );
  }
}
