import { describe, expect, it } from "vitest";

import { fallbackReasonText } from "./fallback-copy";

describe("fallbackReasonText", () => {
  it("names the provider when a key has no credit", () => {
    expect(fallbackReasonText("no_credit", "anthropic")).toBe(
      "Your Anthropic account has no credit.",
    );
    expect(fallbackReasonText("no_credit", "my-proxy")).toBe(
      "Your my-proxy account has no credit.",
    );
  });

  it("keeps the short labels for other reasons", () => {
    expect(fallbackReasonText("rate_limited", "groq")).toBe("rate limited");
    expect(fallbackReasonText("something_new", "groq")).toBe("something_new");
  });
});
