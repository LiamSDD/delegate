import { describe, expect, it } from "vitest";

import { headerAuth } from "./auth";
import { createAnthropicProvider } from "./anthropic";
import { createOpenAICompatibleProvider } from "./openai-compatible";
import { classifyCredit, CreditExhaustedError, type ModelRequest } from "./types";

const request: ModelRequest = {
  model: "m",
  system: "s",
  messages: [{ role: "user", content: "hi" }],
  maxTokens: 64,
};

async function drain(events: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("classifyCredit", () => {
  it.each([
    [402, { type: "error", error: { type: "billing_error", message: "x" } }, "no_credit"],
    [
      429,
      {
        type: "error",
        error: {
          type: "rate_limit_error",
          details: { error_code: "enforced_spend_limit_reached" },
        },
      },
      "no_credit",
    ],
    [429, { error: { code: "credit_balance_exhausted" } }, "no_credit"],
    [429, { error: { code: "project_spend_limit_exceeded" } }, "no_credit"],
    [429, { error: { code: "organization_spend_limit_exceeded" } }, "no_credit"],
    [429, { error: { type: "insufficient_quota" } }, "no_credit"],
    [402, { error: { message: "Insufficient Balance" } }, "no_credit"],
    [429, { error: { type: "rate_limit_error" } }, null],
    [429, "not json", null],
    [401, { error: { type: "authentication_error" } }, null],
  ] as const)("classifyCredit(%i, %j)", (status, body, expected) => {
    expect(classifyCredit(status, body)).toBe(expected);
  });
});

describe("credit errors in the adapters", () => {
  it("anthropic maps a 402 billing error to CreditExhaustedError", async () => {
    const provider = createAnthropicProvider({
      apiKey: "sk-ant-x",
      fetch: () =>
        Promise.resolve(
          new Response('{"type":"error","error":{"type":"billing_error","message":"no credit"}}', {
            status: 402,
            headers: { "content-type": "application/json" },
          }),
        ),
    });
    await expect(drain(provider.stream(request))).rejects.toBeInstanceOf(CreditExhaustedError);
  });

  it("anthropic maps a spend-limit 429 to CreditExhaustedError, not a rate limit", async () => {
    const provider = createAnthropicProvider({
      apiKey: "sk-ant-x",
      fetch: () =>
        Promise.resolve(
          new Response(
            '{"type":"error","error":{"type":"rate_limit_error","message":"limit","details":{"error_code":"enforced_spend_limit_reached"}}}',
            { status: 429, headers: { "content-type": "application/json" } },
          ),
        ),
    });
    await expect(drain(provider.stream(request))).rejects.toBeInstanceOf(CreditExhaustedError);
  });

  it("the OpenAI-compatible adapter maps credit 429 and 402 bodies", async () => {
    for (const [status, body] of [
      [429, '{"error":{"code":"credit_balance_exhausted","message":"out"}}'],
      [402, '{"error":{"message":"Insufficient Balance"}}'],
    ] as const) {
      const provider = createOpenAICompatibleProvider({
        id: "deepseek",
        baseUrl: "https://api.deepseek.com",
        auth: headerAuth("authorization", "Bearer k"),
        fetch: () => Promise.resolve(new Response(body, { status })),
      });
      await expect(drain(provider.stream(request)), String(status)).rejects.toMatchObject({
        name: "CreditExhaustedError",
        providerId: "deepseek",
      });
    }
  });

  it("keeps a plain 429 a rate limit", async () => {
    const provider = createOpenAICompatibleProvider({
      id: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      fetch: () =>
        Promise.resolve(new Response('{"error":{"type":"rate_limit_error"}}', { status: 429 })),
    });
    await expect(drain(provider.stream(request))).rejects.toMatchObject({
      name: "RateLimitedError",
    });
  });
});
