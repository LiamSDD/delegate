import { describe, expect, it } from "vitest";

import { catalogProvider, loadProviderCatalog } from "../providers/catalog";
import { keyHintsFor, keyTail, normaliseSecretInput, secretTail } from "./input";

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

  it("unwraps a shell export line", () => {
    expect(normaliseSecretInput("export OPENAI_API_KEY=sk-proj-x")).toBe("sk-proj-x");
    expect(normaliseSecretInput("  export  GROQ_API_KEY='gsk_abc'\n")).toBe("gsk_abc");
    expect(normaliseSecretInput('export ANTHROPIC_API_KEY = "sk-ant-x"')).toBe("sk-ant-x");
  });

  it("drops zero-width characters and line breaks a copy left inside the key", () => {
    expect(normaliseSecretInput("\uFEFFsk-ab\u200Bc\u200D\u2060")).toBe("sk-abc");
    expect(normaliseSecretInput("sk-proj-abc\ndef\r\nghi")).toBe("sk-proj-abcdefghi");
    expect(normaliseSecretInput('"sk-proj-abc\n  def"')).toBe("sk-proj-abcdef");
    expect(normaliseSecretInput("Bearer\u200B sk-abc")).toBe("sk-abc");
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

describe("secretTail", () => {
  it("shows the end of the key, or of a service account's key id instead of its JSON", () => {
    expect(secretTail("apiKey", " sk-proj-abcd1234 ")).toBe("1234");
    const account = JSON.stringify({
      type: "service_account",
      private_key_id: "0f3e9a7c5b21d4e8",
      private_key: "placeholder, not a key",
      client_email: "delegate@acme-prod.iam.gserviceaccount.com",
    });
    expect(secretTail("serviceAccountJson", account)).toBe("d4e8");
    expect(secretTail("accessToken", ["ya29", "token", "wxyz"].join("."))).toBe("wxyz");
    expect(secretTail("serviceAccountJson", "{ not json")).toBe("");
    expect(secretTail("serviceAccountJson", JSON.stringify({ client_email: "x" }))).toBe("");
  });
});
