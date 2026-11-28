import { claimProbeSlot, healthSince } from "@delegate/db/health";
import {
  parseModelsConfig,
  type ChainEntry,
  type ModelProvider,
  type ModelsConfig,
} from "@delegate/runtime";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import {
  handleModelHealth,
  maybeProbe,
  probeAfterRun,
  PROBE_WINDOW_SECONDS,
  runProbeJob,
  type ProbeJobDeps,
  type ProbeJobOptions,
} from "./probe-job";

const LIVE_ENV = { DATABASE_URL: "postgres://health.test/db" };

const CONFIG: ModelsConfig = parseModelsConfig({
  version: 1,
  providers: [
    {
      id: "keyless",
      kind: "openai-compatible",
      baseUrl: "https://keyless.test/v1",
      keyless: true,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
  ],
  roles: {
    planner: [
      { provider: "keyless", model: "k-model", contextWindow: 32_000, supportsTools: false },
    ],
    worker: [],
    fast: [],
  },
});

const KEYED_CONFIG: ModelsConfig = parseModelsConfig({
  ...CONFIG,
  providers: [
    ...CONFIG.providers,
    {
      id: "trial",
      kind: "openai-compatible",
      baseUrl: "https://trial.test/v1",
      apiKeyEnv: "TRIAL_KEY",
      keyless: false,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
  ],
  roles: {
    ...CONFIG.roles,
    worker: [
      { provider: "trial", model: "t-listed", contextWindow: 32_000, supportsTools: false },
      { provider: "trial", model: "t-gone", contextWindow: 32_000, supportsTools: false },
    ],
  },
});

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

async function asOwner<T>(fn: () => Promise<T>): Promise<T> {
  await app.db.execute(sql`set session authorization postgres`);
  try {
    return await fn();
  } finally {
    await app.db.execute(sql`set session authorization delegate_app_login`);
  }
}

beforeEach(async () => {
  await asOwner(async () => {
    await app.db.execute(sql`delete from model_health`);
    await app.db.execute(sql`delete from model_health_slot`);
  });
});

function fakeDeps(options: { slot: boolean; answer?: string }) {
  const state = { providerCalls: 0 };
  const createProvider = (entry: ChainEntry): ModelProvider => ({
    id: entry.provider.id,
    async *stream() {
      state.providerCalls += 1;
      await Promise.resolve();
      yield { type: "text_delta", text: options.answer ?? "ready" };
      yield { type: "stop", reason: "end" };
    },
  });
  const deps: ProbeJobDeps = { app: () => Promise.resolve(app) };
  const jobOptions: ProbeJobOptions = { config: CONFIG, createProvider };
  return {
    deps,
    jobOptions,
    get providerCalls() {
      return state.providerCalls;
    },
    async prepare() {
      if (!options.slot) await claimProbeSlot(app.db, PROBE_WINDOW_SECONDS);
    },
    recorded: () => healthSince(app.db, new Date(Date.now() - 60 * 60_000)),
  };
}

describe("runProbeJob", () => {
  it("runProbeJob records results when it claims the slot", async () => {
    const fake = fakeDeps({ slot: true });
    await fake.prepare();
    expect(await runProbeJob(fake.deps, LIVE_ENV, fake.jobOptions)).toEqual({
      status: "ran",
      probed: 1,
    });
    expect(await fake.recorded()).toEqual([
      expect.objectContaining({ provider: "keyless", model: "k-model", kind: "text", ok: true }),
    ]);
  });

  it("runProbeJob skips without a DATABASE_URL and calls no model", async () => {
    const fake = fakeDeps({ slot: true });
    expect(await runProbeJob(fake.deps, {}, fake.jobOptions)).toEqual({
      status: "skipped",
      probed: 0,
    });
    expect(fake.providerCalls).toBe(0);
  });

  it("runProbeJob leaves a keyless entry probed within the hour alone", async () => {
    const first = fakeDeps({ slot: true });
    await runProbeJob(first.deps, LIVE_ENV, first.jobOptions);
    await asOwner(() => app.db.execute(sql`delete from model_health_slot`));
    const second = fakeDeps({ slot: true });
    expect(await runProbeJob(second.deps, LIVE_ENV, second.jobOptions)).toEqual({
      status: "ran",
      probed: 0,
    });
    expect(second.providerCalls).toBe(0);
  });

  it("runProbeJob lists each keyed free provider once and stores catalogue rows", async () => {
    const fake = fakeDeps({ slot: true });
    const listed: string[] = [];
    const listing: typeof fetch = (input) => {
      listed.push(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(Response.json({ data: [{ id: "t-listed" }] }));
    };
    const result = await runProbeJob(
      fake.deps,
      { ...LIVE_ENV, TRIAL_KEY: ["trial-", "abcdefghijkl"].join("") },
      { ...fake.jobOptions, config: KEYED_CONFIG, fetch: listing },
    );
    expect(result).toEqual({ status: "ran", probed: 3 });
    expect(listed).toEqual(["https://trial.test/v1/models"]);
    const catalogue = (await fake.recorded()).filter((row) => row.kind === "catalogue");
    expect(catalogue).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: "trial", model: "t-listed", ok: true, failure: null }),
        expect.objectContaining({
          provider: "trial",
          model: "t-gone",
          ok: false,
          failure: "unavailable",
          detail: "trial no longer lists t-gone (used by worker)",
        }),
      ]),
    );
    expect(catalogue).toHaveLength(2);
  });

  it("runProbeJob sends no listing request for a keyless provider", async () => {
    const fake = fakeDeps({ slot: true });
    const listed: string[] = [];
    await runProbeJob(fake.deps, LIVE_ENV, {
      ...fake.jobOptions,
      fetch: (input) => {
        listed.push(input instanceof Request ? input.url : input.toString());
        return Promise.resolve(Response.json({ data: [] }));
      },
    });
    expect(listed).toEqual([]);
  });

  it("runProbeJob records a failed probe with its failure", async () => {
    const fake = fakeDeps({ slot: true, answer: "hello" });
    await runProbeJob(fake.deps, LIVE_ENV, fake.jobOptions);
    expect(await fake.recorded()).toEqual([
      expect.objectContaining({ ok: false, failure: "wrong_answer" }),
    ]);
  });
});

describe("maybeProbe", () => {
  it("maybeProbe skips when the slot is taken and calls no model", async () => {
    const fake = fakeDeps({ slot: false });
    await fake.prepare();
    await maybeProbe(fake.deps, LIVE_ENV, fake.jobOptions);
    expect(fake.providerCalls).toBe(0);
    expect(await fake.recorded()).toEqual([]);
  });

  it("maybeProbe never throws into the run path", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const key = ["nvapi-", "AbC123xyz456"].join("");
    try {
      await expect(
        maybeProbe({ app: () => Promise.reject(new Error(`db down for ${key}`)) }, LIVE_ENV, {
          config: CONFIG,
        }),
      ).resolves.toBeUndefined();
      expect(logged).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logged.mock.calls)).not.toContain(key);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("probeAfterRun", () => {
  it("schedules nothing while health is switched off", () => {
    const scheduled: (() => Promise<void>)[] = [];
    expect(
      probeAfterRun(app, {
        env: { NODE_ENV: "production", DELEGATE_HEALTH: "0" },
        schedule: (task) => scheduled.push(task),
      }),
    ).toBe(false);
    expect(scheduled).toHaveLength(0);
  });

  it("schedules one probe pass when the flag is on and the invocation has time left", async () => {
    const scheduled: (() => Promise<void>)[] = [];
    const fake = fakeDeps({ slot: true });
    expect(
      probeAfterRun(app, {
        env: { ...LIVE_ENV, NODE_ENV: "development", DELEGATE_HEALTH: "1" },
        schedule: (task) => scheduled.push(task),
        leftMs: 120_000,
        job: fake.jobOptions,
      }),
    ).toBe(true);
    expect(scheduled).toHaveLength(1);
    await scheduled[0]?.();
    expect(fake.providerCalls).toBe(1);
  });

  it("does not start a probe pass when the invocation is about to end", () => {
    const scheduled: (() => Promise<void>)[] = [];
    expect(
      probeAfterRun(app, {
        env: { ...LIVE_ENV, NODE_ENV: "development", DELEGATE_HEALTH: "1" },
        schedule: (task) => scheduled.push(task),
        leftMs: 10_000,
      }),
    ).toBe(false);
    expect(scheduled).toHaveLength(0);
  });

  it("swallows a scheduler that refuses outside a request", () => {
    expect(
      probeAfterRun(app, {
        env: { ...LIVE_ENV, NODE_ENV: "development", DELEGATE_HEALTH: "1" },
        schedule: () => {
          throw new Error("after() was called outside a request scope");
        },
        leftMs: 120_000,
      }),
    ).toBe(false);
  });
});

describe("GET /api/internal/models/health", () => {
  const request = (headers: Record<string, string> = {}) =>
    new Request("https://x/api/internal/models/health", { headers });

  it("the cron route refuses a request without the cron bearer when CRON_SECRET is set", async () => {
    const fake = fakeDeps({ slot: true });
    const res = await handleModelHealth(
      request(),
      fake.deps,
      { CRON_SECRET: "s" },
      fake.jobOptions,
    );
    expect(res.status).toBe(401);
    expect(fake.providerCalls).toBe(0);
  });

  it("the cron route skips while health is switched off", async () => {
    const fake = fakeDeps({ slot: true });
    const res = await handleModelHealth(
      request({ authorization: "Bearer s" }),
      fake.deps,
      { ...LIVE_ENV, CRON_SECRET: "s", NODE_ENV: "production", DELEGATE_HEALTH: "0" },
      fake.jobOptions,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "skipped", probed: 0 });
    expect(fake.providerCalls).toBe(0);
  });

  it("the cron route probes with the right bearer when the flag is on", async () => {
    const fake = fakeDeps({ slot: true });
    const res = await handleModelHealth(
      request({ authorization: "Bearer s" }),
      fake.deps,
      { ...LIVE_ENV, CRON_SECRET: "s", NODE_ENV: "development", DELEGATE_HEALTH: "1" },
      fake.jobOptions,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ran", probed: 1 });
  });

  it("the cron route answers a database failure with a neutral 503", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await handleModelHealth(
        request(),
        { app: () => Promise.reject(new Error("db down")) },
        { ...LIVE_ENV, NODE_ENV: "development", DELEGATE_HEALTH: "1" },
        { config: CONFIG },
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: { code: "unavailable", message: "Busy right now, try again in a minute." },
      });
    } finally {
      logged.mockRestore();
    }
  });
});
