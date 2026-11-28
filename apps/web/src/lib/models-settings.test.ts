import { catalogProvider, loadProviderCatalog } from "@delegate/runtime";
import { describe, expect, it } from "vitest";

import {
  checkMessage,
  fieldsFor,
  modelSuggestions,
  orderedProviders,
  pastedKeyPreview,
  settingsRequest,
  withModel,
} from "./models-settings";

const catalog = loadProviderCatalog();

describe("models settings helpers", () => {
  it("the Azure form shows Endpoint, Deployment and API key, all required", () => {
    const fields = fieldsFor(catalogProvider(catalog, "azure-openai"));
    expect(fields.map((view) => [view.field.label, view.requiredText])).toEqual([
      ["Endpoint", "Required"],
      ["Deployment name", "Required"],
      ["API key", "Required"],
    ]);
  });

  it("explains Bedrock's either-or fields", () => {
    const fields = fieldsFor(catalogProvider(catalog, "bedrock"));
    expect(fields.find((view) => view.field.name === "apiKey")?.requiredText).toBe(
      "Or Access key id and Secret access key",
    );
  });

  it("pasting a key with Bearer shows the cleaned tail and any hint", () => {
    const preview = pastedKeyPreview(
      catalogProvider(catalog, "anthropic"),
      "Bearer sk-ant-admin01-xyzw",
    );
    expect(preview).toEqual({
      tail: "xyzw",
      hints: [{ severity: "warn", message: "This is an Admin key; normal requests reject it." }],
    });
    expect(pastedKeyPreview(catalogProvider(catalog, "anthropic"), "   ")).toBeNull();
  });

  it("words a check result", () => {
    expect(checkMessage({ status: "valid", message: "x", models: ["a", "b", "c", "d"] })).toEqual({
      tone: "ok",
      text: "Key works. 4 models available.",
    });
    expect(
      checkMessage({
        status: "no_credit",
        message: "Your OpenAI account has no credit.",
        models: [],
      }),
    ).toEqual({ tone: "error", text: "Your OpenAI account has no credit." });
  });

  it("puts popular providers first and merges live models with defaults", () => {
    expect(
      orderedProviders()
        .slice(0, 2)
        .map((p) => p.id),
    ).toEqual(["anthropic", "openai"]);
    expect(
      modelSuggestions(catalogProvider(catalog, "openai"), ["gpt-6.2-astra", "gpt-7-preview"]).at(
        -1,
      ),
    ).toBe("gpt-7-preview");
  });
});

describe("settingsRequest", () => {
  it("sends only the editable fields and drops empty model ids", () => {
    expect(
      settingsRequest(
        {
          planner: [{ credentialId: "c1", model: " gpt-6.2-astra " }],
          worker: [{ credentialId: "c1", model: "" }],
          fast: [],
        },
        {
          fallbackToFree: true,
          useFreeModels: false,
          runCapUsd: 2,
          monthCapUsd: 20,
          unpricedTokenCap: 300_000,
          monthSpentUsd: 4.2,
        } as Parameters<typeof settingsRequest>[1],
      ),
    ).toEqual({
      roles: { planner: [{ credentialId: "c1", model: "gpt-6.2-astra" }], worker: [], fast: [] },
      fallbackToFree: true,
      useFreeModels: false,
      runCapUsd: 2,
      monthCapUsd: 20,
      unpricedTokenCap: 300_000,
    });
  });

  it("keeps each role's saved effort so saving the page never resets it", () => {
    expect(
      settingsRequest(
        {
          planner: [{ credentialId: "c1", model: "m", effort: "xhigh" }],
          worker: [{ credentialId: "c1", model: "m", effort: null }],
          fast: [{ credentialId: "c1", model: "m" }],
        },
        {
          fallbackToFree: false,
          useFreeModels: false,
          runCapUsd: 2,
          monthCapUsd: 20,
          unpricedTokenCap: 300_000,
        },
      ).roles,
    ).toEqual({
      planner: [{ credentialId: "c1", model: "m", effort: "xhigh" }],
      worker: [{ credentialId: "c1", model: "m" }],
      fast: [{ credentialId: "c1", model: "m" }],
    });
  });

  it("keeps each model's context window and tools switch so saving the page never resets them", () => {
    expect(
      settingsRequest(
        {
          planner: [
            { credentialId: "c1", model: "m", contextWindow: 32_000, supportsTools: false },
          ],
          worker: [{ credentialId: "c1", model: "m", contextWindow: null, supportsTools: true }],
          fast: [{ credentialId: "c1", model: "m" }],
        },
        {
          fallbackToFree: false,
          useFreeModels: false,
          runCapUsd: 2,
          monthCapUsd: 20,
          unpricedTokenCap: 300_000,
        },
      ).roles,
    ).toEqual({
      planner: [{ credentialId: "c1", model: "m", contextWindow: 32_000, supportsTools: false }],
      worker: [{ credentialId: "c1", model: "m", contextWindow: null, supportsTools: true }],
      fast: [{ credentialId: "c1", model: "m" }],
    });
  });

  it("typing a different model id drops the old model's effort, context window and tools switch", () => {
    expect(
      withModel(
        {
          credentialId: "c1",
          model: "m",
          effort: "high",
          contextWindow: 32_000,
          supportsTools: false,
        },
        "n",
      ),
    ).toEqual({ credentialId: "c1", model: "n", effort: null });
  });
});
