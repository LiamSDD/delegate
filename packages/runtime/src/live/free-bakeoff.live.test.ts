import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { freeProbeTargets } from "../health/chain";
import { type ChainEntry, type ProviderConfig } from "../models";
import { type ModelProvider } from "../providers/types";
import { createServerProvider, loadModelsConfig } from "../server";
import { formatBakeoffReport, summariseBakeoff, type BakeoffAttempt } from "./bakeoff-report";
import {
  callModel,
  grade,
  requestFor,
  selectedTasks,
  type BakeoffJudge,
  type CallTimeouts,
  type TaskRequest,
} from "./bakeoff-tasks";
import { loadRepoEnv } from "./env";

const ROUNDS = Number(process.env.BAKEOFF_ROUNDS ?? "2");
const JUDGE_COUNT = 3;
const TIMEOUTS: CallTimeouts = { firstTokenMs: 60_000, totalMs: 120_000 };
const OFFLINE_TIMEOUTS: CallTimeouts = { firstTokenMs: 300_000, totalMs: 600_000 };
const OUT_DIR = fileURLToPath(new URL("../../../../docs/bakeoffs/", import.meta.url));

const env = loadRepoEnv();
const config = loadModelsConfig();
const tasks = selectedTasks(process.env.BAKEOFF_TASKS);

function commit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function secretsOf(provider: ProviderConfig): string[] {
  return [provider.apiKeyEnv, ...(provider.requiredEnv ?? [])]
    .map((name) => (name === undefined ? undefined : env[name]?.trim()))
    .filter((value): value is string => value !== undefined && value.length >= 8);
}

function gapMs(provider: ProviderConfig): number {
  const perMinute =
    provider.limits?.modelRequestsPerMinute ?? provider.limits?.requestsPerMinute ?? 30;
  return Math.ceil(60_000 / perMinute);
}

const lanes = new Map<string, Promise<unknown>>();

function laneOf(entry: ChainEntry): string {
  return entry.provider.limits?.modelRequestsPerMinute === undefined
    ? entry.provider.id
    : `${entry.provider.id}/${entry.model}`;
}

function paced<T>(entry: ChainEntry, work: () => Promise<T>): Promise<T> {
  const provider = entry.provider;
  const lane = laneOf(entry);
  const previous = lanes.get(lane) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      try {
        return await work();
      } finally {
        await new Promise((resolve) => setTimeout(resolve, gapMs(provider)));
      }
    });
  lanes.set(lane, next);
  return next;
}

const providers = new Map<string, ModelProvider>();

function providerFor(entry: ChainEntry): ModelProvider {
  const existing = providers.get(entry.provider.id);
  if (existing !== undefined) return existing;
  const created = createServerProvider(entry, env);
  providers.set(entry.provider.id, created);
  return created;
}

function run(entry: ChainEntry, request: TaskRequest) {
  return paced(entry, () =>
    callModel(
      providerFor(entry),
      entry,
      request,
      entry.interactive ? TIMEOUTS : OFFLINE_TIMEOUTS,
      secretsOf(entry.provider),
    ),
  );
}

function judgesFor(entries: readonly ChainEntry[], candidate: ChainEntry): BakeoffJudge[] {
  return entries
    .filter((entry) => entry !== candidate && entry.interactive)
    .slice(0, JUDGE_COUNT)
    .map((judge) => ({
      name: `${judge.provider.id}/${judge.model}`,
      call: (request) => run(judge, request),
    }));
}

async function bakeEntry(
  entries: readonly ChainEntry[],
  entry: ChainEntry,
): Promise<BakeoffAttempt[]> {
  const attempts: BakeoffAttempt[] = [];
  for (let round = 1; round <= ROUNDS; round += 1)
    for (const task of tasks) {
      if (task === "tools" && !entry.supportsTools) continue;
      const outcome = await run(entry, requestFor(task));
      const graded = await grade(task, outcome, judgesFor(entries, entry));
      attempts.push({
        provider: entry.provider.id,
        model: entry.model,
        task,
        round,
        firstTokenMs: outcome.firstTokenMs,
        totalMs: outcome.totalMs,
        ...graded,
      });
    }
  return attempts;
}

it("bakes off every free model the env can reach and writes a dated report", async () => {
  const entries = freeProbeTargets(config, env, new Map(), Date.now(), { includeOffline: true });
  const attempts = (await Promise.all(entries.map((entry) => bakeEntry(entries, entry)))).flat();
  const date = new Date().toISOString().slice(0, 10);
  const rows = summariseBakeoff(attempts, tasks, ROUNDS);
  const meta = { date, rounds: ROUNDS, tasks: tasks.length, commit: commit() };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(`${OUT_DIR}${date}.md`, formatBakeoffReport(rows, meta));
  writeFileSync(
    `${OUT_DIR}${date}.json`,
    `${JSON.stringify({ ...meta, rows, attempts }, null, 2)}\n`,
  );
  process.stdout.write(formatBakeoffReport(rows, meta));
  expect(existsSync(`${OUT_DIR}${date}.md`)).toBe(true);
}, 3_600_000);
