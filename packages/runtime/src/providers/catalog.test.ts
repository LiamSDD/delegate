import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  catalogProvider,
  isSandboxProvider,
  loadCredentialCatalog,
  loadProviderCatalog,
  parseProviderCatalog,
  SANDBOX_PROVIDER_ID,
} from "./catalog";

const catalog = loadProviderCatalog();
const repo = fileURLToPath(new URL("../../../../", import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(`${repo}${directory}`, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory())
      return ["node_modules", ".next", "fixtures", "testing"].includes(entry.name)
        ? []
        : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("provider catalogue", () => {
  it("covers every provider in spec D3", () => {
    expect(catalog.providers.map((p) => p.id).sort()).toEqual([
      "anthropic",
      "azure-openai",
      "bedrock",
      "cerebras",
      "cohere",
      "custom-openai-compatible",
      "deepseek",
      "fireworks",
      "gemini",
      "groq",
      "huggingface",
      "lm-studio",
      "mistral",
      "nvidia",
      "ollama",
      "openai",
      "openrouter",
      "perplexity",
      "together",
      "vertex",
      "xai",
    ]);
  });

  it("anthropic uses bearer, the 2026-10-21 version and the workspace field", () => {
    const p = catalogProvider(catalog, "anthropic");
    expect(p.adapter).toBe("anthropic");
    expect(p.auth).toBe("bearer");
    expect(p.extraHeaders).toEqual({ "anthropic-version": "2026-10-21" });
    expect(p.fields.map((f) => f.name)).toEqual(["apiKey", "workspaceId"]);
    expect(p.fields[1]).toMatchObject({ required: false, secret: false });
    expect(p.defaultModels.map((m) => m.id)).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
  });

  it("openai uses the responses adapter and lists gpt-6.2-astra first", () => {
    const p = catalogProvider(catalog, "openai");
    expect(p.adapter).toBe("openai-responses");
    expect(p.defaultModels[0]?.id).toBe("gpt-6.2-astra");
  });

  it("bedrock accepts an api key or access keys", () => {
    const f = catalogProvider(catalog, "bedrock").fields;
    expect(f.find((x) => x.name === "apiKey")?.alternativeTo).toEqual([
      "accessKeyId",
      "secretAccessKey",
    ]);
    expect(f.find((x) => x.name === "region")?.required).toBe(true);
  });

  it("azure needs endpoint, deployment and key with the api-key header", () => {
    const p = catalogProvider(catalog, "azure-openai");
    expect(p.auth).toBe("api-key");
    expect(p.fields.filter((x) => x.required).map((x) => x.name)).toEqual([
      "endpoint",
      "deployment",
      "apiKey",
    ]);
  });

  it("validation calls match the research", () => {
    expect(catalogProvider(catalog, "openrouter").validation).toEqual({
      kind: "openrouter-key",
      path: "/api/v1/key",
    });
    expect(catalogProvider(catalog, "deepseek").validation).toEqual({
      kind: "deepseek-balance",
      path: "/user/balance",
    });
    expect(catalogProvider(catalog, "xai").validation).toEqual({
      kind: "xai-api-key",
      path: "/v1/api-key",
    });
  });

  it("every priced paid model has a price and every key hint compiles", () => {
    for (const p of catalog.providers)
      for (const h of p.keyHints) expect(() => new RegExp(h.pattern)).not.toThrow();
    expect(
      catalogProvider(catalog, "anthropic").defaultModels.every((m) => m.price !== undefined),
    ).toBe(true);
  });

  it("marks custom and local providers and gives them a base URL field", () => {
    for (const id of ["ollama", "lm-studio", "custom-openai-compatible"]) {
      const p = catalogProvider(catalog, id);
      expect(p.custom, id).toBe(true);
      expect(
        p.fields.some((f) => f.name === "baseUrl"),
        id,
      ).toBe(true);
    }
    expect(catalogProvider(catalog, "perplexity").chatPath).toBe(
      "/orchestrator/v1/chat/completions",
    );
  });

  it("keeps the build sandbox out of the model catalogue and in the credential catalogue", () => {
    expect(catalog.providers.some(isSandboxProvider)).toBe(false);
    const sandbox = catalogProvider(loadCredentialCatalog(), SANDBOX_PROVIDER_ID);
    expect(sandbox).toMatchObject({ adapter: "sandbox", defaultModels: [] });
    expect(sandbox.fields.map((field) => [field.name, field.secret, field.required])).toEqual([
      ["accessToken", true, true],
      ["teamId", false, true],
      ["projectId", false, true],
    ]);
    const broken = structuredClone(loadCredentialCatalog());
    const entry = broken.providers.find((provider) => provider.id === SANDBOX_PROVIDER_ID);
    if (entry !== undefined) entry.validation = { kind: "models", path: "/models" };
    expect(() => parseProviderCatalog(broken)).toThrow();
  });

  it("throws on an unknown provider and rejects an unknown field name", () => {
    expect(() => catalogProvider(catalog, "nope")).toThrow("Unknown provider nope");
    const broken = structuredClone(catalog) as { providers: { fields: { name: string }[] }[] };
    const first = broken.providers[0]?.fields[0];
    if (first) first.name = "password";
    expect(() => parseProviderCatalog(broken)).toThrow();
  });

  it("no model id from the catalogue appears in source outside config", () => {
    const ids = catalog.providers.flatMap((p) => p.defaultModels.map((m) => m.id));
    const files = ["packages", "apps/web/src"].flatMap((root) =>
      root === "packages"
        ? readdirSync(`${repo}packages`).flatMap((pkg) => {
            try {
              return sourceFiles(`packages/${pkg}/src`);
            } catch {
              return [];
            }
          })
        : sourceFiles(root),
    );
    expect(files.length).toBeGreaterThan(300);
    const offenders = files.flatMap((file) => {
      const text = readFileSync(`${repo}${file}`, "utf8");
      return ids.filter((id) => text.includes(`"${id}"`)).map((id) => `${file}: ${id}`);
    });
    expect(offenders).toEqual([]);
  });
});
