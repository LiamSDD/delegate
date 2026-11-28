import { describe, expect, it } from "vitest";

import { catalogProvider, loadProviderCatalog } from "../providers/catalog";
import { keyHintsFor, keyTail, normaliseSecretInput } from "./input";

describe("normaliseSecretInput", () => {
  it("normalises pasted keys", () => {
    expect(normaliseSecretInput("  sk-abc\n")).toBe("sk-abc");
    expect(normaliseSecretInput('"sk-abc"')).toBe("sk-abc");
    expect(normaliseSecretInput("'sk-abc'")).toBe("sk-abc");
    expect(normaliseSecretInput("Bearer sk-abc")).toBe("sk-abc");
    expect(normaliseSecretInput("bearer   sk-abc ")).toBe("sk-abc");
    expect(normaliseSecretInput("ANTHROPIC_API_KEY=sk-ant-x")).toBe("sk-ant-x");
    expect(normaliseSecretInput('OPENAI_API_KEY="sk-proj-x"\r\n')).toBe("sk-proj-x");
  });

  it("keeps a value with unmatched quotes or inner spaces as typed", () => {
    expect(normaliseSecretInput("\"sk-abc'")).toBe("\"sk-abc'");
    expect(normaliseSecretInput("a b")).toBe("a b");
  });
});

describe("keyHintsFor", () => {
  it("hints warn and never block", () => {
    const anthropic = catalogProvider(loadProviderCatalog(), "anthropic");
    expect(keyHintsFor(anthropic, "sk-ant-admin01-x")).toEqual([
      { severity: "warn", message: "This is an Admin key; normal requests reject it." },
    ]);
    const openrouter = catalogProvider(loadProviderCatalog(), "openrouter");
    expect(keyHintsFor(openrouter, "sk-proj-abc")[0]?.message).toBe(
      "This looks like a key from another provider, not OpenRouter.",
    );
    expect(keyTail("sk-proj-abcd1234")).toBe("1234");
  });

  it("says nothing for an unknown shape and confirms a matching one", () => {
    const catalog = loadProviderCatalog();
    expect(keyHintsFor(catalogProvider(catalog, "mistral"), "plainvalue123")).toEqual([]);
    expect(keyHintsFor(catalogProvider(catalog, "groq"), "gsk_abc")).toEqual([
      { severity: "info", message: "Looks like a Groq key." },
    ]);
    expect(keyTail("abc")).toBe("abc");
  });
});
