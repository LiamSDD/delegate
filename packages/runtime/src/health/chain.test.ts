import { afterEach, describe, expect, it } from "vitest";

import { dailyAllowanceLeft, takeDailyAllowance } from "../daily-allowance";
import { parseModelsConfig, type ChainEntry, type ModelsConfig } from "../models";
import {
  ProviderNetworkError,
  type ModelProvider,
  type ModelStreamEvent,
} from "../providers/types";
import { resetProcessRouterState } from "../router";
import { FREE_PROBE_LIMITS, freeProbeTargets, probeFreeChain, probeKey } from "./chain";
import { type ProbeResult } from "./probe";

const HEALTH_MODELS_CONFIG: ModelsConfig = parseModelsConfig({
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
    {
      id: "other",
      kind: "openai-compatible",
      baseUrl: "https://other.test/v1",
      apiKeyEnv: "OTHER_KEY",
      keyless: false,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
    {
      id: "account",
      kind: "openai-compatible",
      baseUrl: "https://account.test/${ACCOUNT_ID}/v1",
      apiKeyEnv: "ACCOUNT_KEY",
      requiredEnv: ["ACCOUNT_ID"],
      keyless: false,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
    {
      id: "evaluation",
      kind: "openai-compatible",
      baseUrl: "https://evaluation.test/v1",
      keyless: true,
      terms: "evaluation-only",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
    {
      id: "browser",
      kind: "webllm",
      keyless: true,
      terms: "local-only",
      maxClassification: "confidential",
      dataPolicy: "Test double.",
    },
    {
      id: "local",
      kind: "ollama",
      baseUrl: "http://localhost:11434/v1",
      keyless: true,
      terms: "local-only",
      maxClassification: "confidential",
      dataPolicy: "Test double.",
    },
    {
      id: "claude",
      kind: "anthropic",
      apiKeyEnv: "CLAUDE_KEY",
      keyless: false,
      terms: "byok",
      maxClassification: "confidential",
      dataPolicy: "Test double.",
      pricing: {
        "c-model": {
          inputUsdPerMTok: 1,
          outputUsdPerMTok: 1,
          cacheReadUsdPerMTok: 0,
          cacheWriteUsdPerMTok: 0,
        },
      },
    },
  ],
  roles: {
    planner: [
      { provider: "trial", model: "t-model", contextWindow: 32_000, supportsTools: true },
      { provider: "keyless", model: "k-model", contextWindow: 32_000, supportsTools: false },
      { provider: "other", model: "o-model", contextWindow: 32_000, supportsTools: true },
      { provider: "account", model: "a-model", contextWindow: 32_000, supportsTools: true },
      { provider: "evaluation", model: "e-model", contextWindow: 32_000, supportsTools: true },
      { provider: "browser", model: "w-model", contextWindow: 32_000, supportsTools: true },
      { provider: "local", model: "l-model", contextWindow: 32_000, supportsTools: true },
      { provider: "claude", model: "c-model", contextWindow: 200_000, supportsTools: true },
    ],
    worker: [
      { provider: "keyless", model: "k-model", contextWindow: 32_000, supportsTools: false },
      { provider: "trial", model: "t-model", contextWindow: 32_000, supportsTools: true },
    ],
    fast: [{ provider: "keyless", model: "k-model", contextWindow: 32_000, supportsTools: false }],
  },
});

function configWithEntries(count: number): ModelsConfig {
  return parseModelsConfig({
    version: 1,
    providers: HEALTH_MODELS_CONFIG.providers.filter((provider) => provider.id === "keyless"),
    roles: {
      planner: Array.from({ length: count }, (_, index) => ({
        provider: "keyless",
        model: `k-model-${index}`,
        contextWindow: 32_000,
        supportsTools: index % 2 === 0,
      })),
      worker: [],
      fast: [],
    },
  });
}

function answer(request: { tools?: unknown[] }): ModelStreamEvent[] {
  if (request.tools !== undefined && request.tools.length > 0)
    return [
      {
        type: "tool_call_complete",
        call: { id: "c1", name: "record_number", argumentsJson: '{"n":7}' },
      },
      { type: "stop", reason: "tool_use" },
    ];
  return [
    { type: "text_delta", text: "ready" },
    { type: "stop", reason: "end" },
  ];
}

function trackingProviderFactory() {
  const tools = new Map<string, boolean>();
  const state = { inFlight: 0, maxInFlight: 0, calls: 0 };
  return {
    get maxInFlight() {
      return state.maxInFlight;
    },
    get calls() {
      return state.calls;
    },
    supportsTools: (model: string) => tools.get(model) === true,
    create: (entry: ChainEntry): ModelProvider => {
      tools.set(entry.model, entry.supportsTools);
      return {
        id: entry.provider.id,
        async *stream(request) {
          state.calls += 1;
          state.inFlight += 1;
          state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
          try {
            await new Promise((resolve) => setTimeout(resolve, 5));
            yield* answer(request);
          } finally {
            state.inFlight -= 1;
          }
        },
      };
    },
  };
}

const okFactory = (entry: ChainEntry) => trackingProviderFactory().create(entry);

describe("freeProbeTargets", () => {
  it("freeProbeTargets skips BYOK, browser, local and keyed providers without an env key", () => {
    const targets = freeProbeTargets(HEALTH_MODELS_CONFIG, { TRIAL_KEY: "t" }, new Map(), 0);
    expect(targets.map((e) => e.provider.id).sort()).toEqual(["keyless", "trial"]);
  });

  it("freeProbeTargets probes a keyless entry at most once an hour", () => {
    const recent = new Map([[probeKey("keyless", "k-model"), 0]]);
    expect(freeProbeTargets(HEALTH_MODELS_CONFIG, {}, recent, 30 * 60_000)).toEqual([]);
    expect(freeProbeTargets(HEALTH_MODELS_CONFIG, {}, recent, 61 * 60_000)).toHaveLength(1);
  });

  it("freeProbeTargets probes a keyed entry again whenever it is asked", () => {
    const recent = new Map([[probeKey("trial", "t-model"), 0]]);
    const targets = freeProbeTargets(HEALTH_MODELS_CONFIG, { TRIAL_KEY: "t" }, recent, 60_000);
    expect(targets.map((e) => probeKey(e.provider.id, e.model))).toContain("trial/t-model");
  });

  it("freeProbeTargets keeps config order and needs every companion env value", () => {
    const env = { TRIAL_KEY: "t", ACCOUNT_KEY: "a" };
    expect(
      freeProbeTargets(HEALTH_MODELS_CONFIG, env, new Map(), 0).map((e) =>
        probeKey(e.provider.id, e.model),
      ),
    ).toEqual(["trial/t-model", "keyless/k-model"]);
    expect(
      freeProbeTargets(HEALTH_MODELS_CONFIG, { ...env, ACCOUNT_ID: "acc" }, new Map(), 0).map((e) =>
        probeKey(e.provider.id, e.model),
      ),
    ).toEqual(["trial/t-model", "keyless/k-model", "account/a-model"]);
  });
});

describe("freeProbeTargets and offline-only entries", () => {
  const offlineConfig = parseModelsConfig({
    version: 1,
    providers: HEALTH_MODELS_CONFIG.providers.filter((provider) => provider.id === "trial"),
    roles: {
      planner: [
        {
          provider: "trial",
          model: "slow-model",
          contextWindow: 32_000,
          supportsTools: true,
          interactive: false,
        },
        {
          provider: "trial",
          model: "both-model",
          contextWindow: 32_000,
          supportsTools: true,
          interactive: false,
        },
        { provider: "trial", model: "t-model", contextWindow: 32_000, supportsTools: true },
      ],
      worker: [
        { provider: "trial", model: "both-model", contextWindow: 32_000, supportsTools: true },
      ],
      fast: [],
    },
  });
  const keys = (entries: readonly ChainEntry[]) =>
    entries.map((entry) => `${entry.role}:${probeKey(entry.provider.id, entry.model)}`);

  it("freeProbeTargets leaves out entries kept for offline runs", () => {
    expect(keys(freeProbeTargets(offlineConfig, { TRIAL_KEY: "t" }, new Map(), 0))).toEqual([
      "planner:trial/t-model",
      "worker:trial/both-model",
    ]);
  });

  it("freeProbeTargets includes offline entries only when asked, as the bake-off does", () => {
    expect(
      keys(
        freeProbeTargets(offlineConfig, { TRIAL_KEY: "t" }, new Map(), 0, {
          includeOffline: true,
        }),
      ),
    ).toEqual(["planner:trial/slow-model", "planner:trial/both-model", "planner:trial/t-model"]);
  });

  it("probeFreeChain never spends a pass waiting on an offline-only model", async () => {
    const seen = trackingProviderFactory();
    const results = await probeFreeChain({
      config: offlineConfig,
      env: { TRIAL_KEY: "t" },
      lastProbedAt: new Map(),
      createProvider: seen.create,
    });
    expect(results.map((result) => result.model)).not.toContain("slow-model");
  });
});

describe("probeFreeChain", () => {
  it("probeFreeChain sends a tool probe only to tool-capable entries and never more than 2 at once", async () => {
    const seen = trackingProviderFactory();
    const results = await probeFreeChain({
      config: HEALTH_MODELS_CONFIG,
      env: { TRIAL_KEY: "t" },
      lastProbedAt: new Map(),
      createProvider: seen.create,
    });
    expect(results.filter((r) => r.kind === "tool").every((r) => seen.supportsTools(r.model))).toBe(
      true,
    );
    expect(results.map((r) => `${probeKey(r.provider, r.model)}:${r.kind}`).sort()).toEqual([
      "keyless/k-model:text",
      "trial/t-model:text",
      "trial/t-model:tool",
    ]);
    expect(seen.maxInFlight).toBeLessThanOrEqual(2);
  });

  it("probeFreeChain runs two probes in parallel when there are enough", async () => {
    const seen = trackingProviderFactory();
    await probeFreeChain({
      config: configWithEntries(6),
      env: {},
      lastProbedAt: new Map(),
      createProvider: seen.create,
    });
    expect(seen.maxInFlight).toBe(FREE_PROBE_LIMITS.concurrency);
  });

  it("probeFreeChain never probes more than 24 entries", async () => {
    const results = await probeFreeChain({
      config: configWithEntries(40),
      env: {},
      lastProbedAt: new Map(),
      createProvider: okFactory,
    });
    expect(new Set(results.map((r) => probeKey(r.provider, r.model))).size).toBe(24);
    expect(results.map((r) => r.model)).toContain("k-model-0");
    expect(results.map((r) => r.model)).not.toContain("k-model-24");
  });

  it("probeFreeChain stops at its signal and drops the probes it cut short", async () => {
    const controller = new AbortController();
    let calls = 0;
    const results = await probeFreeChain({
      config: configWithEntries(6),
      env: {},
      lastProbedAt: new Map(),
      signal: controller.signal,
      createProvider: (entry) => ({
        id: entry.provider.id,
        async *stream(request, options) {
          calls += 1;
          if (entry.model === "k-model-0" && (request.tools?.length ?? 0) === 0) {
            yield* answer(request);
            return;
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, entry.model === "k-model-0" ? 5 : 200);
            options?.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              resolve();
            });
          });
          if (entry.model === "k-model-0") controller.abort();
          if (options?.signal?.aborted === true)
            throw new ProviderNetworkError(entry.provider.id, "aborted");
          yield* answer(request);
        },
      }),
    });
    expect(results).toEqual([
      expect.objectContaining({ model: "k-model-0", kind: "text", ok: true }),
    ]);
    expect(calls).toBeLessThan(9);
  });

  it("probeFreeChain records a provider that cannot be built as a failed probe", async () => {
    const results = await probeFreeChain({
      config: HEALTH_MODELS_CONFIG,
      env: {},
      lastProbedAt: new Map(),
      createProvider: () => {
        throw new Error("Provider keyless has no baseUrl");
      },
    });
    expect(results).toEqual([
      expect.objectContaining({ provider: "keyless", ok: false, failure: "network" }),
    ]);
  });

  it("probeFreeChain redacts the owner's env key if a provider echoes it", async () => {
    const key = ["owner", "trial", "secret"].join("-");
    const results = await probeFreeChain({
      config: HEALTH_MODELS_CONFIG,
      env: { TRIAL_KEY: key },
      lastProbedAt: new Map([[probeKey("keyless", "k-model"), 0]]),
      now: () => 1_000,
      createProvider: (entry) => ({
        id: entry.provider.id,
        stream: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.reject(new Error(`bad key ${key}`)),
          }),
        }),
      }),
    });
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect(result.detail).not.toContain(key);
  });
});

const HOUR_MS = 60 * 60_000;

function meteredConfig(): ModelsConfig {
  const base = {
    kind: "openai-compatible" as const,
    terms: "public-demo-ok" as const,
    maxClassification: "public" as const,
    dataPolicy: "Test double.",
  };
  return parseModelsConfig({
    version: 1,
    providers: [
      {
        ...base,
        id: "capped",
        baseUrl: "https://capped.test/v1",
        apiKeyEnv: "CAPPED_KEY",
        keyless: false,
        limits: { requestsPerMinute: 20, requestsPerDay: 50 },
      },
      {
        ...base,
        id: "single",
        baseUrl: "https://single.test/v1",
        keyless: true,
        limits: { requestsPerMinute: 1.5, maxConcurrent: 1 },
      },
      {
        ...base,
        id: "serial",
        baseUrl: "https://serial.test/v1",
        apiKeyEnv: "SERIAL_KEY",
        keyless: false,
        limits: { maxConcurrent: 1 },
      },
      {
        ...base,
        id: "open",
        baseUrl: "https://open.test/v1",
        apiKeyEnv: "OPEN_KEY",
        keyless: false,
      },
    ],
    roles: {
      planner: [
        { provider: "capped", model: "cap-model", contextWindow: 32_000, supportsTools: true },
        { provider: "single", model: "one", contextWindow: 32_000, supportsTools: true },
        { provider: "single", model: "two", contextWindow: 32_000, supportsTools: true },
        { provider: "serial", model: "s-model", contextWindow: 32_000, supportsTools: true },
        { provider: "open", model: "open-model", contextWindow: 32_000, supportsTools: true },
      ],
      worker: [],
      fast: [],
    },
  });
}

const METERED_ENV = { CAPPED_KEY: "c", SERIAL_KEY: "s", OPEN_KEY: "o" };

function inFlightTracker() {
  const now = new Map<string, number>();
  const peak = new Map<string, number>();
  const calls: { key: string; tools: boolean }[] = [];
  const bump = (key: string, by: number) => {
    const value = (now.get(key) ?? 0) + by;
    now.set(key, value);
    peak.set(key, Math.max(peak.get(key) ?? 0, value));
  };
  return {
    calls,
    peak: (key: string) => peak.get(key) ?? 0,
    create: (entry: ChainEntry): ModelProvider => ({
      id: entry.provider.id,
      async *stream(request) {
        const model = probeKey(entry.provider.id, request.model);
        calls.push({ key: model, tools: (request.tools?.length ?? 0) > 0 });
        bump(entry.provider.id, 1);
        bump(model, 1);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          yield* answer(request);
        } finally {
          bump(entry.provider.id, -1);
          bump(model, -1);
        }
      },
    }),
  };
}

function remember(latest: Map<string, number>, results: readonly ProbeResult[]): void {
  for (const result of results)
    latest.set(probeKey(result.provider, result.model), Date.parse(result.probedAt));
}

describe("probes stay inside each provider's limits", () => {
  afterEach(() => {
    resetProcessRouterState();
  });

  it("probes a provider with a daily allowance with the text call only", async () => {
    const tracker = inFlightTracker();
    const results = await probeFreeChain({
      config: meteredConfig(),
      env: METERED_ENV,
      lastProbedAt: new Map(),
      createProvider: tracker.create,
      now: () => 0,
    });
    expect(
      results.filter((r) => r.provider === "capped").map((r) => `${r.model}:${r.kind}`),
    ).toEqual(["cap-model:text"]);
    expect(
      results.filter((r) => r.provider === "single").map((r) => `${r.model}:${r.kind}`),
    ).toEqual(["one:text", "two:text"]);
    expect(results.filter((r) => r.provider === "open").map((r) => `${r.model}:${r.kind}`)).toEqual(
      ["open-model:text", "open-model:tool"],
    );
  });

  it("spends at most a tenth of a daily allowance over a day of passes every 10 minutes", async () => {
    const tracker = inFlightTracker();
    const latest = new Map<string, number>();
    const day = Date.parse("2026-11-28T00:00:00Z");
    for (let pass = 0; pass < 144; pass += 1) {
      const at = day + pass * 10 * 60_000;
      remember(
        latest,
        await probeFreeChain({
          config: meteredConfig(),
          env: METERED_ENV,
          lastProbedAt: latest,
          createProvider: tracker.create,
          now: () => at,
        }),
      );
    }
    const count = (key: string) => tracker.calls.filter((call) => call.key === key).length;
    expect(count("capped/cap-model")).toBeLessThanOrEqual(5);
    expect(count("capped/cap-model")).toBeGreaterThan(0);
    expect(count("single/one")).toBeLessThanOrEqual(24);
    expect(count("serial/s-model")).toBeLessThanOrEqual(24);
  });

  it("probes a provider that allows one call at a time at most once an hour", () => {
    const recent = new Map([
      [probeKey("serial", "s-model"), 0],
      [probeKey("single", "one"), 0],
    ]);
    const due = (at: number) =>
      freeProbeTargets(meteredConfig(), METERED_ENV, recent, at).map((e) =>
        probeKey(e.provider.id, e.model),
      );
    expect(due(30 * 60_000)).not.toContain("serial/s-model");
    expect(due(30 * 60_000)).not.toContain("single/one");
    expect(due(61 * 60_000)).toContain("serial/s-model");
  });

  it("waits for a share of the daily allowance before probing a capped provider again", () => {
    const recent = new Map([[probeKey("capped", "cap-model"), 0]]);
    const due = (at: number) =>
      freeProbeTargets(meteredConfig(), METERED_ENV, recent, at).map((e) =>
        probeKey(e.provider.id, e.model),
      );
    expect(due(2 * HOUR_MS)).not.toContain("capped/cap-model");
    expect(due(5 * HOUR_MS)).toContain("capped/cap-model");
  });

  it("debits each probe from the router's daily allowance", async () => {
    const tracker = inFlightTracker();
    const config = meteredConfig();
    const capped = config.providers.find((provider) => provider.id === "capped");
    if (capped === undefined) throw new Error("capped");
    await probeFreeChain({
      config,
      env: METERED_ENV,
      lastProbedAt: new Map(),
      createProvider: tracker.create,
      now: () => 0,
    });
    expect(dailyAllowanceLeft(capped, 0)).toBe(49);
  });

  it("skips a capped provider whose daily allowance is already spent", async () => {
    const tracker = inFlightTracker();
    const config = meteredConfig();
    const capped = config.providers.find((provider) => provider.id === "capped");
    if (capped === undefined) throw new Error("capped");
    for (let call = 0; call < 50; call += 1) takeDailyAllowance(capped, 0);
    const results = await probeFreeChain({
      config,
      env: METERED_ENV,
      lastProbedAt: new Map(),
      createProvider: tracker.create,
      now: () => 0,
    });
    expect(tracker.calls.map((call) => call.key)).not.toContain("capped/cap-model");
    expect(results.map((r) => r.provider)).not.toContain("capped");
  });

  it("never has two calls in flight on a provider that allows one", async () => {
    const tracker = inFlightTracker();
    await probeFreeChain({
      config: meteredConfig(),
      env: METERED_ENV,
      lastProbedAt: new Map(),
      createProvider: tracker.create,
    });
    expect(tracker.peak("single")).toBe(1);
    expect(tracker.peak("serial")).toBe(1);
  });

  it("runs an entry's text and tool probes one after the other", async () => {
    const tracker = inFlightTracker();
    await probeFreeChain({
      config: configWithEntries(4),
      env: {},
      lastProbedAt: new Map(),
      createProvider: tracker.create,
    });
    for (let index = 0; index < 4; index += 1)
      expect(tracker.peak(probeKey("keyless", `k-model-${String(index)}`))).toBe(1);
  });
});
