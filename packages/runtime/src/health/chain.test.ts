import { describe, expect, it } from "vitest";

import { parseModelsConfig, type ChainEntry, type ModelsConfig } from "../models";
import {
  ProviderNetworkError,
  type ModelProvider,
  type ModelStreamEvent,
} from "../providers/types";
import { FREE_PROBE_LIMITS, freeProbeTargets, probeFreeChain, probeKey } from "./chain";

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
