import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { catalogProvider, loadCredentialCatalog, loadProviderCatalog } from "../providers/catalog";
import {
  authFor,
  baseUrlFor,
  malformedFields,
  missingFields,
  validateCredential,
  type CredentialValues,
} from "./validate";

const CATALOG = loadProviderCatalog();
const secret = (...parts: string[]): string => parts.join("");

const VALUES: Record<string, CredentialValues> = {
  anthropic: { apiKey: secret("sk-ant-api03-", "x".repeat(10)) },
  openai: { apiKey: secret("sk-proj-", "abc") },
  openrouter: { apiKey: secret("sk-or-v1-", "0".repeat(64)) },
  deepseek: { apiKey: "dk" },
  xai: { apiKey: secret("xai-", "abc") },
  gemini: { apiKey: "g" },
};

interface Seen {
  url: string;
  method: string;
  headers: Headers;
}

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

function fixtureFetch(status: number, name?: string, seen: Seen[] = []): typeof fetch {
  return (input, init) => {
    seen.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
    });
    return Promise.resolve(new Response(name === undefined ? "{}" : fixture(name), { status }));
  };
}

const failing =
  (message: string): typeof fetch =>
  () =>
    Promise.reject(new TypeError(message));

const run = (id: string, status: number, name?: string) =>
  validateCredential(catalogProvider(CATALOG, id), VALUES[id] ?? {}, {
    fetchImpl: fixtureFetch(status, name),
  });

describe("validateCredential", () => {
  it.each([
    ["anthropic", 200, "anthropic-models.json", "valid", ["claude-fable-5-2", "claude-opus-5-5"]],
    ["anthropic", 401, "anthropic-401.json", "invalid", []],
    ["openai", 200, "openai-models.json", "valid", ["gpt-6.2-astra"]],
    ["openai", 429, "openai-429-credit.json", "no_credit", []],
    ["openrouter", 200, "openrouter-key.json", "valid", []],
    ["deepseek", 200, "deepseek-balance-empty.json", "no_credit", []],
    ["deepseek", 200, "deepseek-balance.json", "valid", []],
    ["xai", 200, "xai-api-key-blocked.json", "invalid", []],
    ["gemini", 200, "gemini-models.json", "valid", ["gemini-4-neon"]],
  ] as const)("%s answers %i with %s → %s", async (id, status, name, expected, models) => {
    const check = await run(id, status, name);
    expect(check.status).toBe(expected);
    for (const model of models) expect(check.models).toContain(model);
  });

  it("messages", async () => {
    expect((await run("anthropic", 401, "anthropic-401.json")).message).toBe(
      "Anthropic rejected this key. Check that you copied all of it.",
    );
    expect((await run("deepseek", 200, "deepseek-balance-empty.json")).message).toBe(
      "Your DeepSeek account has no credit.",
    );
    expect((await run("openrouter", 200, "openrouter-key.json")).credit).toEqual({
      remaining: 4.5,
      currency: "USD",
      freeDailyRemaining: 50,
    });
    expect((await run("deepseek", 200, "deepseek-balance.json")).credit).toEqual({
      remaining: 12.4,
      currency: "USD",
    });
    expect((await run("openai", 503)).status).toBe("unreachable");
  });

  it("calls the documented paths with the provider's headers", async () => {
    const seen: Seen[] = [];
    await validateCredential(
      catalogProvider(CATALOG, "anthropic"),
      { ...VALUES.anthropic, workspaceId: "wrkspc_1" },
      { fetchImpl: fixtureFetch(200, "anthropic-models.json", seen) },
    );
    await validateCredential(catalogProvider(CATALOG, "openrouter"), VALUES.openrouter ?? {}, {
      fetchImpl: fixtureFetch(200, "openrouter-key.json", seen),
    });
    await validateCredential(catalogProvider(CATALOG, "xai"), VALUES.xai ?? {}, {
      fetchImpl: fixtureFetch(200, "xai-api-key-blocked.json", seen),
    });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "GET https://api.anthropic.com/v1/models",
      "GET https://openrouter.ai/api/v1/key",
      "GET https://api.x.ai/v1/api-key",
    ]);
    expect(seen[0]?.headers.get("authorization")).toMatch(/^Bearer sk-ant-api03-/);
    expect(seen[0]?.headers.get("anthropic-version")).toBe("2026-10-21");
    expect(seen[0]?.headers.get("anthropic-workspace-id")).toBe("wrkspc_1");
  });

  it("missing fields stop before any request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const check = await validateCredential(
      catalogProvider(CATALOG, "azure-openai"),
      { apiKey: "k" },
      { fetchImpl },
    );
    expect(check).toMatchObject({
      status: "needs_field",
      message: "Azure OpenAI needs: Endpoint, Deployment name.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("network failure is unreachable and the message carries no key", async () => {
    const key = secret("sk-proj-", "secret123456");
    const check = await validateCredential(
      catalogProvider(CATALOG, "openai"),
      { apiKey: key },
      { fetchImpl: failing(`ECONNREFUSED ${key}`) },
    );
    expect(check.status).toBe("unreachable");
    expect(check.message).not.toContain(key);
    expect(JSON.stringify(check)).not.toContain(key);
  });

  it("bedrock with an API key validates on mantle models", async () => {
    const seen: Seen[] = [];
    const check = await validateCredential(
      catalogProvider(CATALOG, "bedrock"),
      { region: "eu-west-1", apiKey: "bedrock-api-key" },
      { fetchImpl: fixtureFetch(200, "openai-models.json", seen) },
    );
    expect(check.status).toBe("valid");
    expect(seen[0]?.url).toBe("https://bedrock-mantle.eu-west-1.api.aws/v1/models");
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer bedrock-api-key");
  });

  it("bedrock with access keys signs the request", async () => {
    const seen: Seen[] = [];
    await validateCredential(
      catalogProvider(CATALOG, "bedrock"),
      { region: "us-east-1", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "s" },
      { fetchImpl: fixtureFetch(200, "openai-models.json", seen), now: () => new Date(0) },
    );
    expect(seen[0]?.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//,
    );
  });

  it("custom base URLs go through guardUrl first", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const check = await validateCredential(
      catalogProvider(CATALOG, "custom-openai-compatible"),
      { baseUrl: "http://169.254.169.254/v1" },
      { fetchImpl, guardUrl: () => Promise.reject(new Error("blocked")) },
    );
    expect(check).toMatchObject({ status: "unreachable", message: "That address is not allowed." });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("warns on a key that looks wrong but still checks it", async () => {
    const check = await validateCredential(
      catalogProvider(CATALOG, "openrouter"),
      { apiKey: secret("sk-proj-", "abc") },
      { fetchImpl: fixtureFetch(401) },
    );
    expect(check.status).toBe("invalid");
    expect(check.warnings).toEqual([
      "This looks like a key from another provider, not OpenRouter.",
    ]);
  });
});

describe("missingFields, baseUrlFor and authFor", () => {
  it("accepts either alternative and fills templates", async () => {
    const bedrock = catalogProvider(CATALOG, "bedrock");
    expect(missingFields(bedrock, { region: "us-east-1", apiKey: "k" })).toEqual([]);
    expect(
      missingFields(bedrock, { region: "us-east-1", accessKeyId: "a", secretAccessKey: "s" }),
    ).toEqual([]);
    expect(missingFields(bedrock, { region: "us-east-1" })).toEqual([
      "apiKey",
      "accessKeyId",
      "secretAccessKey",
    ]);
    expect(baseUrlFor(bedrock, { region: "us-east-1" })).toBe(
      "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
    );
    expect(
      baseUrlFor(catalogProvider(CATALOG, "azure-openai"), {
        endpoint: "https://r.openai.azure.com/",
      }),
    ).toBe("https://r.openai.azure.com/openai/v1");
    expect(
      baseUrlFor(catalogProvider(CATALOG, "vertex"), {
        projectId: "example.com:acme-prod",
        location: "global",
      }),
    ).toBe(
      "https://aiplatform.googleapis.com/v1/projects/example.com%3Aacme-prod/locations/global/endpoints/openapi",
    );
    expect(baseUrlFor(catalogProvider(CATALOG, "ollama"), {})).toBe("http://localhost:11434/v1");
    const azure = authFor(catalogProvider(CATALOG, "azure-openai"), { apiKey: "k" }, {});
    expect(await azure.headers({ method: "GET", url: "u", body: "" })).toEqual({ "api-key": "k" });
    const ollama = authFor(catalogProvider(CATALOG, "ollama"), {}, {});
    expect(await ollama.headers({ method: "GET", url: "u", body: "" })).toEqual({});
  });
});

describe("field formats", () => {
  const bedrock = catalogProvider(CATALOG, "bedrock");
  const vertex = catalogProvider(CATALOG, "vertex");

  it("accept real regions, project ids and locations", () => {
    for (const region of ["us-east-1", "eu-central-2", "ap-southeast-4", "us-gov-west-1"])
      expect(malformedFields(bedrock, { region })).toEqual([]);
    for (const projectId of ["acme-prod", "my-project-123456", "example.com:acme-prod"])
      expect(malformedFields(vertex, { projectId, location: "global" })).toEqual([]);
    for (const location of ["global", "us-central1", "europe-west4", "northamerica-northeast1"])
      expect(malformedFields(vertex, { projectId: "acme-prod", location })).toEqual([]);
  });

  it("hold a Build sandbox's Vercel project id to no cloud model format", () => {
    const sandbox = catalogProvider(loadCredentialCatalog(), "vercel-sandbox");
    expect(
      malformedFields(sandbox, {
        accessToken: "t",
        teamId: "team_abc123",
        projectId: "prj_def456",
      }),
    ).toEqual([]);
  });

  it("refuse values that would bend the provider URL", () => {
    for (const region of ["evil.example", "us-east-1.evil", "US-EAST-1", "us-east-1/x", "us"])
      expect(malformedFields(bedrock, { region })).toEqual(["region"]);
    for (const projectId of ["p 1", "acme/../x", "Acme-Prod", "ab", "acme-prod-"])
      expect(malformedFields(vertex, { projectId, location: "global" })).toEqual(["projectId"]);
    for (const location of ["global/../x", "us central1", "Global", "europe-west4?x"])
      expect(malformedFields(vertex, { projectId: "acme-prod", location })).toEqual(["location"]);
    expect(() => baseUrlFor(bedrock, { region: "evil.example" })).toThrow(
      "Region must look like us-east-1.",
    );
    expect(() => baseUrlFor(vertex, { projectId: "p 1", location: "global" })).toThrow(
      "Project id",
    );
  });

  it("stop the check before any request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const check = await validateCredential(
      bedrock,
      { region: "us-east-1.evil", apiKey: "k" },
      { fetchImpl },
    );
    expect(check).toMatchObject({
      status: "needs_field",
      message: "Region must look like us-east-1.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
