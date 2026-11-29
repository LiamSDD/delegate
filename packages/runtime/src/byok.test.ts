import { readFileSync } from "node:fs";

import { BYOK_SPEND_CAP_ID, defaultPolicy, ZERO_SPEND_ID } from "@delegate/policy";
import { describe, expect, it } from "vitest";

import { callModel } from "./agent/model-call";
import { createRunContext } from "./agent/context";
import { Budget, BudgetExceededError } from "./budget";
import { type RunByok } from "./byok";
import { byokRunBudget } from "./byok-provider";
import { createRunEmitter } from "./agent/emitter";
import { resolveChain } from "./models";
import { applyLearnedOrder } from "./routing/learned";
import { assistantPolicies, loadModelsConfig, runBudgetFor, createServerProvider } from "./server";
import { textTurn, scriptedProvider, TEST_MODELS_CONFIG } from "./testing/fakes";
import { type EffortLevel, type ModelRequest } from "./providers/types";
import { type RunEventDraft } from "./events";

const OPUS_PRICE = {
  inputUsdPerMTok: 4,
  outputUsdPerMTok: 20,
  cacheReadUsdPerMTok: 0.4,
  cacheWriteUsdPerMTok: 5,
};
const KEY = ["sk-ant-api03-", "visitor-secret-key"].join("");

const BYOK_OPUS: RunByok = {
  credentials: [{ credentialId: "cred-1", providerId: "anthropic", values: { apiKey: KEY } }],
  roles: {
    planner: [],
    worker: [
      {
        credentialId: "cred-1",
        model: "claude-opus-5-5",
        contextWindow: 1_000_000,
        supportsTools: true,
        price: OPUS_PRICE,
      },
    ],
    fast: [],
  },
  fallbackToFree: true,
  caps: { runMicroUsd: 2_000_000, monthRemainingMicroUsd: 20_000_000, unpricedTokens: 300_000 },
};

const CTX = {
  config: TEST_MODELS_CONFIG,
  audience: "public-demo" as const,
  environment: "server" as const,
  classification: "public" as const,
};

const request: Omit<ModelRequest, "model"> = {
  system: "s",
  messages: [{ role: "user", content: "hi" }],
  maxTokens: 100,
};

describe("byok chains", () => {
  it("user entries come first and the free chain follows", () => {
    const chain = resolveChain("worker", {}, { ...CTX, byok: BYOK_OPUS });
    expect(chain.map((e) => `${e.provider.id}:${e.model}`)).toEqual([
      "anthropic:claude-opus-5-5",
      "fake:fake-worker",
    ]);
    expect(chain[0]?.credentialId).toBe("cred-1");
    expect(chain[0]?.provider.terms).toBe("byok");
    expect(chain[1]?.credentialId).toBeUndefined();
  });

  it("fallback off leaves only user entries", () => {
    expect(
      resolveChain("worker", {}, { ...CTX, byok: { ...BYOK_OPUS, fallbackToFree: false } }),
    ).toHaveLength(1);
    expect(
      resolveChain("planner", {}, { ...CTX, byok: { ...BYOK_OPUS, fallbackToFree: false } }).map(
        (e) => e.model,
      ),
    ).toEqual(["fake-planner"]);
  });

  it("accepts a model id the catalogue has never heard of", () => {
    const future: RunByok = {
      ...BYOK_OPUS,
      roles: {
        ...BYOK_OPUS.roles,
        worker: [
          {
            credentialId: "cred-1",
            model: "claude-future-9",
            contextWindow: 2_000_000,
            supportsTools: true,
            price: null,
          },
        ],
      },
    };
    const [entry] = resolveChain("worker", {}, { ...CTX, byok: future });
    expect(entry).toMatchObject({
      model: "claude-future-9",
      contextWindow: 2_000_000,
      unverified: true,
      price: null,
    });
  });

  it("learned routing never reorders user entries", () => {
    const chain = resolveChain("worker", {}, { ...CTX, byok: BYOK_OPUS });
    const ordered = applyLearnedOrder(chain, {
      order: [
        {
          provider: "fake",
          model: "fake-worker",
          trials: 10,
          passRate: 1,
          ci: [0.7, 1],
          p50LatencyMs: 100,
        },
      ],
    });
    expect(ordered.chain[0]?.credentialId).toBe("cred-1");
  });
});

describe("byok budgets", () => {
  it("byok budget is the smaller of the run cap and the month remainder", () => {
    expect(
      byokRunBudget({
        runMicroUsd: 2_000_000,
        monthRemainingMicroUsd: 500_000,
        unpricedTokens: 300_000,
      }),
    ).toEqual({ maxTokens: 600_000, maxMicroUsd: 500_000 });
    expect(runBudgetFor("public-demo", undefined)).toEqual({ maxTokens: 300_000, maxMicroUsd: 0 });
    const unpriced: RunByok = {
      ...BYOK_OPUS,
      roles: {
        ...BYOK_OPUS.roles,
        worker: BYOK_OPUS.roles.worker.map((entry) => ({ ...entry, price: null })),
      },
    };
    expect(runBudgetFor("public-demo", unpriced)).toEqual({
      maxTokens: 300_000,
      maxMicroUsd: 2_000_000,
    });
  });

  it("a run that mixes priced and unpriced models keeps the visitor's unpriced token cap", () => {
    const mixed: RunByok = {
      ...BYOK_OPUS,
      roles: {
        ...BYOK_OPUS.roles,
        fast: BYOK_OPUS.roles.worker.map((entry) => ({ ...entry, price: null })),
      },
      caps: { ...BYOK_OPUS.caps, unpricedTokens: 120_000 },
    };
    expect(runBudgetFor("public-demo", mixed)).toEqual({
      maxTokens: 120_000,
      maxMicroUsd: 2_000_000,
    });
    expect(runBudgetFor("public-demo", BYOK_OPUS)).toEqual({
      maxTokens: 600_000,
      maxMicroUsd: 2_000_000,
    });
  });

  function byokContext(byok: RunByok, maxMicroUsd: number, events: RunEventDraft[]) {
    const provider = scriptedProvider("anthropic", () =>
      textTurn("done", {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    );
    const free = scriptedProvider("fake", () => textTurn("free"));
    const ctx = createRunContext({
      runId: "run_1",
      workspaceId: "ws_1",
      audience: "public-demo",
      classification: "public",
      config: TEST_MODELS_CONFIG,
      env: {},
      byok,
      emitter: createRunEmitter((event) => {
        events.push(event);
        return Promise.resolve();
      }),
      budget: new Budget({ run: { maxTokens: 10_000_000, maxMicroUsd } }),
      policies: [defaultPolicy],
      createProvider: (entry) => (entry.credentialId === undefined ? free : provider),
    });
    return { ctx, provider, free };
  }

  it("a priced user call is charged and a run stops at its cap", async () => {
    const events: RunEventDraft[] = [];
    const { ctx } = byokContext(BYOK_OPUS, 1_000_000, events);
    await expect(callModel(ctx, { role: "worker", request })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    const generous = byokContext(BYOK_OPUS, 100_000_000, []);
    const result = await callModel(generous.ctx, { role: "worker", request });
    expect(result.usage.costMicroUsd).toBe(24_000_000);
  });

  it("free entries stay free in a byok run", async () => {
    const { ctx } = byokContext(BYOK_OPUS, 1, []);
    const result = await callModel(ctx, { role: "planner", request });
    expect(result.provider).toBe("fake");
    expect(result.usage.costMicroUsd).toBe(0);
  });
});

describe("byok providers", () => {
  it("the key reaches the provider and nowhere else", async () => {
    const seen: Headers[] = [];
    const events: RunEventDraft[] = [];
    const [entry] = resolveChain("worker", {}, { ...CTX, byok: BYOK_OPUS });
    if (entry === undefined) throw new Error("no entry");
    const ctx = createRunContext({
      runId: "run_1",
      workspaceId: "ws_1",
      audience: "public-demo",
      classification: "public",
      config: loadModelsConfig(),
      env: {},
      byok: { ...BYOK_OPUS, fallbackToFree: false },
      emitter: createRunEmitter((event) => {
        events.push(event);
        return Promise.resolve();
      }),
      budget: new Budget({ run: byokRunBudget(BYOK_OPUS.caps) }),
      policies: [defaultPolicy],
      createProvider: (candidate) =>
        createServerProvider(
          candidate,
          {},
          (_input, init) => {
            seen.push(new Headers(init?.headers));
            return Promise.resolve(
              new Response(
                `{"type":"error","error":{"type":"authentication_error","message":"invalid key ${KEY}"}}`,
                { status: 401, headers: { "content-type": "application/json" } },
              ),
            );
          },
          BYOK_OPUS.credentials[0],
        ),
    });
    await callModel(ctx, { role: "worker", request }).catch(() => undefined);
    expect(seen[0]?.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it("refuses a user entry without its credential", () => {
    const [entry] = resolveChain("worker", {}, { ...CTX, byok: BYOK_OPUS });
    if (entry === undefined) throw new Error("no entry");
    expect(() => createServerProvider(entry, {})).toThrow(/No saved key/);
  });
});

describe("byok secret values", () => {
  it("redacts only secret fields, never ordinary words such as a region", async () => {
    const { byokSecretValues } = await import("./byok");
    const secrets = byokSecretValues({
      ...BYOK_OPUS,
      credentials: [
        {
          credentialId: "v",
          providerId: "vertex",
          values: {
            projectId: "acme-prod",
            location: "global",
            serviceAccountJson: JSON.stringify({
              client_email: "runner@acme.iam.gserviceaccount.com",
              private_key: [
                "-----BEGIN",
                "PRIVATE KEY-----\nabc\n-----END",
                "PRIVATE KEY-----\n",
              ].join(" "),
              private_key_id: "0123456789abcdef",
            }),
          },
        },
        {
          credentialId: "b",
          providerId: "bedrock",
          values: {
            region: "us-east-1",
            accessKeyId: "AKIAEXAMPLE",
            secretAccessKey: "s3cr3t-value",
          },
        },
      ],
    });
    expect(secrets).toContain("s3cr3t-value");
    expect(secrets).toContain("0123456789abcdef");
    expect(secrets.some((value) => value.includes("BEGIN PRIVATE KEY"))).toBe(true);
    for (const plain of ["global", "acme-prod", "us-east-1", "AKIAEXAMPLE"])
      expect(secrets, plain).not.toContain(plain);
  });
});

describe("failure copy with the visitor's own key", () => {
  it("names the provider when a key has no credit instead of blaming free capacity", async () => {
    const { classifyFailure } = await import("./agent/mission-runner");
    const { NoModelAvailableError } = await import("./router");
    const failure = classifyFailure(
      new NoModelAvailableError("worker", [
        { provider: "anthropic", model: "m", reason: "no_credit", ownKey: true },
      ]),
    );
    expect(failure).toEqual({
      code: "no_credit",
      message:
        'Your Anthropic account has no credit. Add credit, or turn on "Fall back to free models" in Settings → Models.',
    });
    expect(
      classifyFailure(
        new NoModelAvailableError("worker", [
          { provider: "pollinations", model: "m", reason: "no_credit" },
        ]),
      ).message,
    ).toMatch(/^Free model capacity/);
  });
});

describe("own-key usage outside the event log", () => {
  it("reports only usage served by the visitor's key", async () => {
    const { reportOwnKeyUsage } = await import("./server");
    const seen: { microUsd: number; tokens: number }[] = [];
    const emit = reportOwnKeyUsage((spend) => seen.push(spend));
    const usage = {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd: 700,
      provider: "anthropic",
      model: "m",
    };
    await emit({ runId: "r", type: "usage.updated", payload: { ...usage, ownKey: true } });
    await emit({ runId: "r", type: "usage.updated", payload: usage });
    expect(seen).toEqual([{ microUsd: 700, tokens: 120 }]);
  });
});

describe("byok effort", () => {
  const withEffort = (
    providerId: string,
    model: string,
    effort: EffortLevel | undefined,
  ): RunByok => ({
    credentials: [
      {
        credentialId: "cred-e",
        providerId,
        values: { apiKey: ["sk-", "test-", providerId].join("") },
      },
    ],
    roles: {
      planner: [],
      worker: [
        {
          credentialId: "cred-e",
          model,
          contextWindow: 128_000,
          supportsTools: true,
          price: null,
          ...(effort === undefined ? {} : { effort }),
        },
      ],
      fast: [],
    },
    fallbackToFree: false,
    caps: BYOK_OPUS.caps,
  });

  const entryFor = (byok: RunByok) => resolveChain("worker", {}, { ...CTX, byok })[0];

  it("carries an effort the model accepts into the chain with the catalogue output limit", () => {
    expect(entryFor(withEffort("anthropic", "claude-opus-5-5", "max"))).toMatchObject({
      reasoningEffort: "max",
      maxOutputTokens: 128_000,
    });
    expect(entryFor(withEffort("anthropic", "claude-opus-5-5", undefined))?.reasoningEffort).toBe(
      undefined,
    );
  });

  it("drops an effort the catalogue does not list for that model", () => {
    expect(
      entryFor(withEffort("mistral", "mistral-large-latest", "high"))?.reasoningEffort,
    ).toBeUndefined();
    expect(entryFor(withEffort("openai", "gpt-6.2-astra", "max"))?.reasoningEffort).toBeUndefined();
    expect(entryFor(withEffort("openai", "gpt-6.2-astra", "high"))?.reasoningEffort).toBe("high");
  });

  async function sentBody(byok: RunByok): Promise<Record<string, unknown>> {
    const bodies: Record<string, unknown>[] = [];
    const ctx = createRunContext({
      runId: "run_e",
      workspaceId: "ws_1",
      audience: "public-demo",
      classification: "public",
      config: loadModelsConfig(),
      env: {},
      byok,
      emitter: createRunEmitter(() => Promise.resolve()),
      budget: new Budget({ run: byokRunBudget(byok.caps, true) }),
      policies: [defaultPolicy],
      createProvider: (candidate) =>
        createServerProvider(
          candidate,
          {},
          (_input, init) => {
            bodies.push(
              JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
                string,
                unknown
              >,
            );
            return Promise.resolve(
              new Response('{"error":{"type":"invalid_request_error","message":"stop"}}', {
                status: 400,
                headers: { "content-type": "application/json" },
              }),
            );
          },
          byok.credentials[0],
        ),
    });
    await callModel(ctx, { role: "worker", request }).catch(() => undefined);
    const [body] = bodies;
    if (body === undefined) throw new Error("no request was sent");
    return body;
  }

  it("a run on Claude sends the stored effort as output_config.effort", async () => {
    const body = await sentBody(withEffort("anthropic", "claude-sonnet-5-5", "high"));
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body).not.toHaveProperty("temperature");
  });

  it("a run on OpenAI sends the stored effort as reasoning.effort", async () => {
    const body = await sentBody(withEffort("openai", "gpt-6.2-astra", "low"));
    expect(body.reasoning).toEqual({ effort: "low" });
  });

  const FABLE_PRICE = {
    inputUsdPerMTok: 8,
    outputUsdPerMTok: 40,
    cacheReadUsdPerMTok: 0.2,
    cacheWriteUsdPerMTok: 10,
  };
  const TWO_DOLLAR_CAPS = { ...BYOK_OPUS.caps, runMicroUsd: 2_000_000 };

  function pricedMax(model: string, price: typeof OPUS_PRICE): RunByok {
    const byok = withEffort("anthropic", model, "max");
    return {
      ...byok,
      roles: { ...byok.roles, worker: byok.roles.worker.map((entry) => ({ ...entry, price })) },
      caps: TWO_DOLLAR_CAPS,
    };
  }

  function worstCaseMicroUsd(body: Record<string, unknown>, price: typeof OPUS_PRICE): number {
    const maxTokens = typeof body.max_tokens === "number" ? body.max_tokens : Infinity;
    const promptTokens = Math.ceil(JSON.stringify(body.messages).length / 4) + 1_000;
    return (
      maxTokens * price.outputUsdPerMTok +
      promptTokens * Math.max(price.inputUsdPerMTok, price.cacheWriteUsdPerMTok)
    );
  }

  async function sentConcurrently(
    byok: RunByok,
    calls: number,
    maxTokens: number,
  ): Promise<Record<string, unknown>[]> {
    const bodies: Record<string, unknown>[] = [];
    let releaseAll: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const ctx = createRunContext({
      runId: "run_cap",
      workspaceId: "ws_1",
      audience: "public-demo",
      classification: "public",
      config: loadModelsConfig(),
      env: {},
      byok,
      emitter: createRunEmitter(() => Promise.resolve()),
      budget: new Budget({ run: byokRunBudget(byok.caps) }),
      policies: [defaultPolicy],
      createProvider: (candidate) =>
        createServerProvider(
          candidate,
          {},
          async (_input, init) => {
            bodies.push(
              JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
                string,
                unknown
              >,
            );
            if (bodies.length === calls) releaseAll();
            await held;
            return new Response('{"error":{"type":"invalid_request_error","message":"stop"}}', {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          },
          byok.credentials[0],
        ),
    });
    await Promise.all(
      Array.from({ length: calls }, () =>
        callModel(ctx, { role: "worker", request: { ...request, maxTokens } }).catch(
          () => undefined,
        ),
      ),
    );
    return bodies;
  }

  it("a run at max effort with a $2 cap never sends a max_tokens it cannot pay for", async () => {
    const [fable] = await sentConcurrently(pricedMax("claude-fable-5-2", FABLE_PRICE), 1, 400);
    if (fable === undefined) throw new Error("no request was sent");
    expect(worstCaseMicroUsd(fable, FABLE_PRICE)).toBeLessThanOrEqual(2_000_000);
    expect(fable).toMatchObject({ max_tokens: 400, output_config: { effort: "high" } });

    const [opus] = await sentConcurrently(pricedMax("claude-opus-5-5", OPUS_PRICE), 1, 400);
    expect(opus).toMatchObject({ max_tokens: 64_000, output_config: { effort: "max" } });
  });

  it("calls in flight together share the $2 cap instead of each assuming all of it", async () => {
    const bodies = await sentConcurrently(pricedMax("claude-opus-5-5", OPUS_PRICE), 3, 3_000);
    expect(bodies).toHaveLength(3);
    const total = bodies.reduce((sum, body) => sum + worstCaseMicroUsd(body, OPUS_PRICE), 0);
    expect(total).toBeLessThanOrEqual(2_000_000);
    expect(bodies.map((body) => body.max_tokens)).toEqual([64_000, 3_000, 3_000]);
    expect(bodies.map((body) => (body.output_config as { effort: string }).effort)).toEqual([
      "max",
      "high",
      "high",
    ]);
  });

  it("an OpenAI-compatible provider gets reasoning_effort only where the catalogue lists it", async () => {
    expect(
      (await sentBody(withEffort("groq", "openai/gpt-oss-120b", "high"))).reasoning_effort,
    ).toBe("high");
    expect(
      await sentBody(withEffort("mistral", "mistral-large-latest", "high")),
    ).not.toHaveProperty("reasoning_effort");
  });
});

describe("chat and reflection policies", () => {
  const ruleIds = (policies: ReturnType<typeof assistantPolicies>) =>
    policies.flatMap((policy) => policy.rules.map((rule) => rule.id));

  it("keep the zero-spend rule on the free models", () => {
    expect(ruleIds(assistantPolicies("public-demo", undefined))).toContain(ZERO_SPEND_ID);
  });

  it("swap zero spend for the visitor's spend cap when their key is in use", () => {
    const capped = { ...BYOK_OPUS, caps: { ...BYOK_OPUS.caps, monthRemainingMicroUsd: 700_000 } };
    const policies = assistantPolicies("public-demo", capped);
    expect(ruleIds(policies)).not.toContain(ZERO_SPEND_ID);
    const cap = policies
      .flatMap((policy) => policy.rules)
      .find((rule) => rule.id === BYOK_SPEND_CAP_ID);
    expect(cap).toMatchObject({ kind: "spend_cap", perRunMicroUsd: 700_000 });
    expect(ruleIds(assistantPolicies("owner", capped))).not.toContain(ZERO_SPEND_ID);
  });

  it("are what answerQuestion and the reflection step run under", () => {
    const source = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
    expect(source).not.toContain("policies: [options.audience");
    expect(source).not.toContain("policies: [audience");
    expect(source.match(/policies: assistantPolicies\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });
});
