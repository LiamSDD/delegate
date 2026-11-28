import { describe, expect, it } from "vitest";

import { parseModelsConfig, type ModelsConfig } from "../models";
import {
  CATALOGUE_TIMEOUT_MS,
  catalogueProviders,
  detectCatalogueDrift,
  fetchModelListing,
  parseModelListing,
  probeCatalogues,
  rolesUsing,
} from "./drift";
import { ProbeResultSchema } from "./probe";

const DRIFT_CONFIG: ModelsConfig = parseModelsConfig({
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
      apiKeyEnv: "EVALUATION_KEY",
      keyless: false,
      terms: "evaluation-only",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
    {
      id: "unused",
      kind: "openai-compatible",
      baseUrl: "https://unused.test/v1",
      apiKeyEnv: "UNUSED_KEY",
      keyless: false,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Test double.",
    },
  ],
  roles: {
    planner: [
      { provider: "keyless", model: "k-model", contextWindow: 32_000, supportsTools: false },
      { provider: "account", model: "a-model", contextWindow: 32_000, supportsTools: true },
      { provider: "evaluation", model: "e-model", contextWindow: 32_000, supportsTools: true },
    ],
    worker: [
      { provider: "trial", model: "t-model", contextWindow: 32_000, supportsTools: true },
      { provider: "trial", model: "u-model", contextWindow: 32_000, supportsTools: true },
    ],
    fast: [{ provider: "trial", model: "u-model", contextWindow: 32_000, supportsTools: true }],
  },
});

const providerOf = (id: string) => {
  const provider = DRIFT_CONFIG.providers.find((candidate) => candidate.id === id);
  if (provider === undefined) throw new Error(id);
  return provider;
};

const TRIAL_KEY = ["trial-", "abcdefghijkl"].join("");
const fakeKey = (name: string) => [name, "key-1234"].join("-");

interface Seen {
  url: string;
  init: RequestInit | undefined;
}

function listingFetch(body: unknown, status = 200, seen: Seen[] = []): typeof fetch {
  return (input, init) => {
    seen.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
}

describe("detectCatalogueDrift", () => {
  it("detectCatalogueDrift warns about a configured model the provider no longer lists", () => {
    expect(detectCatalogueDrift(DRIFT_CONFIG, { trial: ["u-model", "other-model"] })).toEqual([
      {
        provider: "trial",
        model: "t-model",
        roles: ["worker"],
        message: "trial no longer lists t-model (used by worker)",
      },
    ]);
  });

  it("detectCatalogueDrift says nothing about a provider it could not list", () => {
    expect(detectCatalogueDrift(DRIFT_CONFIG, {})).toEqual([]);
  });

  it("detectCatalogueDrift names every role that uses a missing model once", () => {
    expect(detectCatalogueDrift(DRIFT_CONFIG, { trial: [] })).toEqual([
      expect.objectContaining({ model: "t-model", roles: ["worker"] }),
      {
        provider: "trial",
        model: "u-model",
        roles: ["worker", "fast"],
        message: "trial no longer lists u-model (used by worker, fast)",
      },
    ]);
  });

  it("rolesUsing lists the roles of a configured model in role order", () => {
    expect(rolesUsing(DRIFT_CONFIG, "trial", "u-model")).toEqual(["worker", "fast"]);
    expect(rolesUsing(DRIFT_CONFIG, "trial", "gone")).toEqual([]);
  });
});

describe("parseModelListing", () => {
  it("parseModelListing reads an OpenAI-style listing and rejects anything else", () => {
    expect(parseModelListing({ data: [{ id: "a" }, { id: "b" }] })).toEqual(["a", "b"]);
    expect(() => parseModelListing({ models: [] })).toThrow();
  });

  it("parseModelListing drops the models/ prefix some providers put on ids", () => {
    expect(parseModelListing({ data: [{ id: "models/g-model" }] })).toEqual(["g-model"]);
  });
});

describe("fetchModelListing", () => {
  it("fetchModelListing sends the adapter's bearer header to the models endpoint", async () => {
    const seen: Seen[] = [];
    const ids = await fetchModelListing(
      providerOf("trial"),
      TRIAL_KEY,
      listingFetch({ data: [{ id: "t-model" }] }, 200, seen),
    );
    expect(ids).toEqual(["t-model"]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://trial.test/v1/models");
    expect(seen[0]?.init?.method).toBe("GET");
    expect(new Headers(seen[0]?.init?.headers).get("authorization")).toBe(`Bearer ${TRIAL_KEY}`);
    expect(seen[0]?.init?.redirect).toBe("error");
  });

  it("fetchModelListing sends no authorization header without a key", async () => {
    const seen: Seen[] = [];
    await fetchModelListing(
      providerOf("keyless"),
      undefined,
      listingFetch({ data: [] }, 200, seen),
    );
    expect(new Headers(seen[0]?.init?.headers).has("authorization")).toBe(false);
  });

  it("fetchModelListing fills the base URL from the env", async () => {
    const seen: Seen[] = [];
    await fetchModelListing(
      providerOf("account"),
      fakeKey("account"),
      listingFetch({ data: [] }, 200, seen),
      {
        env: { ACCOUNT_ID: "acct 1" },
      },
    );
    expect(seen[0]?.url).toBe("https://account.test/acct%201/v1/models");
  });

  it("fetchModelListing throws on an error status without echoing the body", async () => {
    const echo = `Incorrect API key provided: ${TRIAL_KEY}`;
    const error: unknown = await fetchModelListing(
      providerOf("trial"),
      TRIAL_KEY,
      listingFetch(echo, 401),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("trial models listing answered HTTP 401");
    expect((error as Error).message).not.toContain(TRIAL_KEY);
  });

  it("fetchModelListing gives up after its timeout", async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason instanceof Error ? init.signal.reason : new Error("aborted"));
        });
      });
    await expect(
      fetchModelListing(providerOf("trial"), TRIAL_KEY, hanging, { timeoutMs: 5 }),
    ).rejects.toThrow();
    expect(CATALOGUE_TIMEOUT_MS).toBe(10_000);
  });
});

describe("probeCatalogues", () => {
  it("catalogueProviders lists keyed free providers in the roles whose env is set", () => {
    expect(catalogueProviders(DRIFT_CONFIG, {}).map((provider) => provider.id)).toEqual([]);
    expect(
      catalogueProviders(DRIFT_CONFIG, {
        TRIAL_KEY,
        ACCOUNT_KEY: fakeKey("account"),
        EVALUATION_KEY: fakeKey("evaluation"),
        UNUSED_KEY: fakeKey("unused"),
      }).map((provider) => provider.id),
    ).toEqual(["trial"]);
    expect(
      catalogueProviders(DRIFT_CONFIG, {
        TRIAL_KEY,
        ACCOUNT_KEY: fakeKey("account"),
        ACCOUNT_ID: "acct",
      }).map((provider) => provider.id),
    ).toEqual(["account", "trial"]);
  });

  it("probeCatalogues stores one catalogue row per configured model of each listed provider", async () => {
    const rows = await probeCatalogues({
      config: DRIFT_CONFIG,
      env: { TRIAL_KEY },
      fetch: listingFetch({ data: [{ id: "u-model" }] }),
      now: () => Date.parse("2026-11-28T10:00:00Z"),
    });
    expect(rows.map((row) => ProbeResultSchema.parse(row))).toEqual([
      {
        provider: "trial",
        model: "t-model",
        kind: "catalogue",
        ok: false,
        latencyMs: 0,
        firstTokenMs: null,
        failure: "unavailable",
        detail: "trial no longer lists t-model (used by worker)",
        probedAt: "2026-11-28T10:00:00.000Z",
      },
      {
        provider: "trial",
        model: "u-model",
        kind: "catalogue",
        ok: true,
        latencyMs: 0,
        firstTokenMs: null,
        failure: null,
        detail: null,
        probedAt: "2026-11-28T10:00:00.000Z",
      },
    ]);
  });

  it("probeCatalogues records nothing for a provider whose listing failed", async () => {
    const rows = await probeCatalogues({
      config: DRIFT_CONFIG,
      env: { TRIAL_KEY },
      fetch: listingFetch({ error: "busy" }, 503),
    });
    expect(rows).toEqual([]);
  });

  it("probeCatalogues sends no request once its signal has fired", async () => {
    const seen: Seen[] = [];
    const rows = await probeCatalogues({
      config: DRIFT_CONFIG,
      env: { TRIAL_KEY },
      fetch: listingFetch({ data: [] }, 200, seen),
      signal: AbortSignal.abort(),
    });
    expect(rows).toEqual([]);
    expect(seen).toEqual([]);
  });
});
