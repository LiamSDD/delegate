import { describe, expect, it } from "vitest";

import { redactSecrets } from "./redact";

describe("redactSecrets", () => {
  it("redacts known values and every documented key shape", () => {
    expect(redactSecrets("Incorrect API key provided: sk-" + "proj-abc123XYZabc123XYZ.", [])).toBe(
      "Incorrect API key provided: [redacted].",
    );
    expect(redactSecrets("key sk-ant-api03-" + "a".repeat(90) + "AA bad")).toBe(
      "key [redacted] bad",
    );
    expect(redactSecrets("x sk-or-v1-" + "0".repeat(64))).toBe("x [redacted]");
    expect(redactSecrets("token nvapi-" + "ABCDEF1234567890abcdef")).toBe("token [redacted]");
    expect(redactSecrets("Authorization: Bearer abc.def.ghi")).toBe(
      "Authorization: Bearer [redacted]",
    );
    expect(redactSecrets("my secret is hunter2", ["hunter2"])).toBe("my secret is [redacted]");
    expect(
      redactSecrets("AKIAABCDEFGHIJKLMNOP and wJalrXUtnFEMI/K7MDENG", ["wJalrXUtnFEMI/K7MDENG"]),
    ).toBe("[redacted] and [redacted]");
  });

  it("redacts the other provider shapes and leaves ordinary text alone", () => {
    for (const key of [
      "gsk_ABCDEFGH1234",
      "xai-ABCDEFGH1234",
      "csk-ABCDEFGH1234",
      "pplx-ABCDEFGH1234",
      "hf_ABCDEFGH1234",
      "AIzaSyA1234567890abcdefghij",
      "ASIAABCDEFGHIJKLMNOP",
    ])
      expect(redactSecrets(`got ${key} here`), key).toBe("got [redacted] here");
    expect(redactSecrets("ask-me about desk-top risk-free tasks")).toBe(
      "ask-me about desk-top risk-free tasks",
    );
  });

  it("prefers the longest known value and ignores empty ones", () => {
    expect(redactSecrets("abc abcdef", ["abc", "abcdef", ""])).toBe("[redacted] [redacted]");
  });
});
