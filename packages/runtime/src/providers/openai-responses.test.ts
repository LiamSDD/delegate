import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { bearerAuth, headerAuth } from "./auth";
import { createOpenAIResponsesProvider, toResponsesBody } from "./openai-responses";
import {
  CreditExhaustedError,
  ProviderHttpError,
  RateLimitedError,
  toJsonSchema,
  type ModelRequest,
  type ModelStreamEvent,
} from "./types";

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const LOOKUP = z.object({ q: z.string() });
const TOOL_REQUEST: ModelRequest = {
  model: "ignored",
  system: "You are a researcher.",
  messages: [{ role: "user", content: "Find x" }],
  maxTokens: 512,
  temperature: 0.4,
  tools: [{ name: "lookup", description: "Look up a fact", inputSchema: LOOKUP }],
};

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function providerWith(response: () => Response, seen: Seen[] = [], extra = {}) {
  return createOpenAIResponsesProvider({
    id: "openai",
    baseUrl: "https://api.openai.com/v1",
    auth: bearerAuth("sk-test"),
    fetch: (input, init) => {
      seen.push({
        url: input instanceof Request ? input.url : input.toString(),
        headers: new Headers(init?.headers),
        body: JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
          string,
          unknown
        >,
      });
      return Promise.resolve(response());
    },
    ...extra,
  });
}

const sse = (name: string) => () =>
  new Response(fixture(name), { status: 200, headers: { "content-type": "text/event-stream" } });

async function collect(events: AsyncIterable<ModelStreamEvent>): Promise<ModelStreamEvent[]> {
  const out: ModelStreamEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("toResponsesBody", () => {
  it("maps chat messages, tools and json schema to a Responses body", () => {
    const body = toResponsesBody(TOOL_REQUEST, "gpt-6.2-astra");
    expect(body).toMatchObject({
      model: "gpt-6.2-astra",
      stream: true,
      tool_choice: "auto",
      instructions: "You are a researcher.",
      max_output_tokens: 512,
      store: false,
    });
    expect(body.tools).toEqual([
      {
        type: "function",
        name: "lookup",
        description: "Look up a fact",
        parameters: toJsonSchema(LOOKUP),
        strict: true,
      },
    ]);
    expect("temperature" in body).toBe(false);
    expect(body.reasoning).toEqual({ effort: "medium" });
    const schema = toResponsesBody(
      {
        ...TOOL_REQUEST,
        tools: [],
        reasoningEffort: "high",
        responseFormat: { type: "json_schema", name: "answer", schema: LOOKUP },
      },
      "gpt-6.2-astra",
    );
    expect(schema.text).toEqual({
      format: { type: "json_schema", name: "answer", schema: toJsonSchema(LOOKUP), strict: true },
    });
    expect(schema.reasoning).toEqual({ effort: "high" });
    expect("tools" in schema).toBe(false);
  });

  it("echoes tool results back as function_call_output items", () => {
    const body = toResponsesBody(
      {
        ...TOOL_REQUEST,
        messages: [
          { role: "user", content: "Find x" },
          {
            role: "assistant",
            content: "Looking.",
            toolCalls: [{ id: "call_1", name: "lookup", argumentsJson: '{"q":"x"}' }],
          },
          { role: "tool", toolCallId: "call_1", name: "lookup", content: "x is 1" },
        ],
      },
      "gpt-6.2-astra",
    );
    expect(body.input).toEqual([
      { role: "user", content: "Find x" },
      { role: "assistant", content: "Looking." },
      { type: "function_call", call_id: "call_1", name: "lookup", arguments: '{"q":"x"}' },
      { type: "function_call_output", call_id: "call_1", output: "x is 1" },
    ]);
  });
});

describe("createOpenAIResponsesProvider", () => {
  it("streams text, usage and stop", async () => {
    const seen: Seen[] = [];
    const events = await collect(
      providerWith(sse("responses-text.sse"), seen).stream(
        { ...TOOL_REQUEST, tools: [], model: "gpt-6.2-astra" },
        {},
      ),
    );
    expect(seen[0]?.url).toBe("https://api.openai.com/v1/responses");
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer sk-test");
    expect(seen[0]?.body.model).toBe("gpt-6.2-astra");
    expect(events).toEqual([
      { type: "text_delta", text: "Hello" },
      { type: "text_delta", text: " world" },
      {
        type: "usage",
        usage: { inputTokens: 12, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 0 },
      },
      { type: "stop", reason: "end", raw: "completed" },
    ]);
  });

  it("streams text, a tool call, usage and stop", async () => {
    const events = await collect(
      providerWith(sse("responses-tool.sse")).stream(
        { ...TOOL_REQUEST, model: "gpt-6.2-astra" },
        {},
      ),
    );
    expect(events.map((e) => e.type)).toEqual([
      "tool_call_delta",
      "tool_call_complete",
      "usage",
      "stop",
    ]);
    expect(events[0]).toMatchObject({ type: "tool_call_delta", id: "call_1", name: "lookup" });
    expect(events[1]).toEqual({
      type: "tool_call_complete",
      call: { id: "call_1", name: "lookup", argumentsJson: '{"q":"x"}' },
    });
    expect(events[3]).toMatchObject({ type: "stop", reason: "tool_use" });
  });

  it("sends organization and project headers when set", async () => {
    const seen: Seen[] = [];
    await collect(
      providerWith(sse("responses-text.sse"), seen, {
        organization: "org_1",
        project: "proj_1",
      }).stream(TOOL_REQUEST, {}),
    );
    expect(seen[0]?.headers.get("openai-organization")).toBe("org_1");
    expect(seen[0]?.headers.get("openai-project")).toBe("proj_1");
  });

  it("429 credit_balance_exhausted becomes CreditExhaustedError", async () => {
    const provider = providerWith(
      () => new Response(fixture("responses-error-credit.json"), { status: 429 }),
    );
    await expect(collect(provider.stream(TOOL_REQUEST, {}))).rejects.toBeInstanceOf(
      CreditExhaustedError,
    );
  });

  it("keeps a plain 429 a rate limit and redacts an echoed key", async () => {
    await expect(
      collect(
        providerWith(
          () => new Response('{"error":{"type":"rate_limit_error"}}', { status: 429 }),
        ).stream(TOOL_REQUEST, {}),
      ),
    ).rejects.toBeInstanceOf(RateLimitedError);
    const leaked = "sk-" + "proj-abcdefghijklmnop";
    const failure = await collect(
      providerWith(
        () =>
          new Response(`{"error":{"message":"Incorrect API key provided: ${leaked}"}}`, {
            status: 401,
          }),
      ).stream(TOOL_REQUEST, {}),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderHttpError);
    expect((failure as ProviderHttpError).bodySnippet).not.toContain(leaked);
  });

  it("redacts an echoed key of any shape sent through a header", async () => {
    const apiKey = ["zz", "custom", "value", "9876"].join("-");
    const failure = await collect(
      providerWith(
        () =>
          new Response(`{"error":{"message":"Access denied for key ${apiKey}"}}`, {
            status: 401,
          }),
        [],
        { auth: headerAuth("api-key", apiKey) },
      ).stream(TOOL_REQUEST, {}),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderHttpError);
    expect((failure as ProviderHttpError).bodySnippet).toContain("[redacted]");
    expect((failure as ProviderHttpError).bodySnippet).not.toContain(apiKey);
  });

  it("maps an incomplete response and a failed response", async () => {
    const incomplete = () =>
      new Response(
        'event: response.incomplete\ndata: {"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"usage":{"input_tokens":1,"output_tokens":2}}}\n\n',
        { status: 200 },
      );
    expect((await collect(providerWith(incomplete).stream(TOOL_REQUEST, {}))).at(-1)).toEqual({
      type: "stop",
      reason: "max_tokens",
      raw: "max_output_tokens",
    });
    const failed = () =>
      new Response(
        'event: response.failed\ndata: {"type":"response.failed","response":{"status":"failed","error":{"code":"server_error","message":"x"}}}\n\n',
        { status: 200 },
      );
    expect((await collect(providerWith(failed).stream(TOOL_REQUEST, {}))).at(-1)).toEqual({
      type: "stop",
      reason: "error",
      raw: "server_error",
    });
  });
});
