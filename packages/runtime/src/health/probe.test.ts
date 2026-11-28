import { describe, expect, it } from "vitest";

import { type ChainEntry, type ProviderConfig } from "../models";
import {
  CreditExhaustedError,
  ProviderHttpError,
  ProviderNetworkError,
  ProviderTimeoutError,
  RateLimitedError,
  type ModelProvider,
  type ModelRequest,
  type ModelStreamEvent,
  type StreamOptions,
} from "../providers/types";
import { PROBE_MAX_TOKENS, PROBE_TIMEOUTS, ProbeResultSchema, probeEntry } from "./probe";

const provider: ProviderConfig = {
  id: "free",
  kind: "openai-compatible",
  baseUrl: "https://free.test/v1",
  keyless: true,
  terms: "public-demo-ok",
  maxClassification: "public",
  dataPolicy: "Test double.",
};

const entry: ChainEntry = {
  role: "worker",
  provider,
  model: "free-text",
  contextWindow: 32_000,
  supportsTools: false,
  quirks: ["q-1"],
  reasoningEffort: "low",
  interactive: true,
  unverified: false,
};

const toolEntry: ChainEntry = { ...entry, model: "free-tools", supportsTools: true };

interface RecordingProvider extends ModelProvider {
  requests: ModelRequest[];
  options: (StreamOptions | undefined)[];
}

function scriptedProvider(turns: ModelStreamEvent[][]): RecordingProvider {
  const requests: ModelRequest[] = [];
  const options: (StreamOptions | undefined)[] = [];
  return {
    id: provider.id,
    requests,
    options,
    async *stream(request, streamOptions) {
      requests.push(request);
      options.push(streamOptions);
      await Promise.resolve();
      yield* turns[requests.length - 1] ?? [];
    },
  };
}

function throwingProvider(error: Error): ModelProvider {
  return {
    id: provider.id,
    stream: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
    }),
  };
}

function textTurn(text: string): ModelStreamEvent[] {
  return [
    { type: "text_delta", text },
    { type: "stop", reason: "end" },
  ];
}

function reasoningOnlyTurn(text: string): ModelStreamEvent[] {
  return [
    { type: "reasoning_delta", text },
    { type: "stop", reason: "end" },
  ];
}

function toolTurn(name: string, args: unknown): ModelStreamEvent[] {
  const argumentsJson = JSON.stringify(args);
  return [
    { type: "tool_call_delta", index: 0, id: "c1", name, argumentsDelta: argumentsJson },
    { type: "tool_call_complete", call: { id: "c1", name, argumentsJson } },
    { type: "stop", reason: "tool_use" },
  ];
}

function httpError(status: number, body = "error"): ProviderHttpError {
  return new ProviderHttpError(provider.id, status, body);
}

function clock(...values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? 0;
    index += 1;
    return value;
  };
}

describe("probeEntry", () => {
  it("probeEntry passes a text probe whose answer contains the word ready", async () => {
    const result = await probeEntry(entry, scriptedProvider([textTurn("Ready.")]), {
      now: clock(0, 400),
    });
    expect(result).toMatchObject({ kind: "text", ok: true, failure: null, latencyMs: 400 });
    expect(ProbeResultSchema.parse(result)).toEqual(result);
  });

  it("probeEntry marks a reasoning-only answer as empty", async () => {
    const result = await probeEntry(entry, scriptedProvider([reasoningOnlyTurn("thinking")]));
    expect(result).toMatchObject({ ok: false, failure: "empty" });
  });

  it("probeEntry gives reasoning models room: 512 output tokens for each probe", () => {
    expect(PROBE_MAX_TOKENS).toBe(512);
  });

  it("probeEntry never asks for more than the entry's own output cap", async () => {
    const scripted = scriptedProvider([textTurn("ready")]);
    await probeEntry({ ...entry, maxOutputTokens: 200 }, scripted);
    expect(scripted.requests[0]?.maxTokens).toBe(200);
    const roomy = scriptedProvider([textTurn("ready")]);
    await probeEntry({ ...entry, maxOutputTokens: 1_500 }, roomy);
    expect(roomy.requests[0]?.maxTokens).toBe(PROBE_MAX_TOKENS);
  });

  it("probeEntry marks reasoning cut off at max_tokens as cut_off, not empty", async () => {
    const result = await probeEntry(
      entry,
      scriptedProvider([
        [
          { type: "reasoning_delta", text: "Let me think about how to say ready" },
          { type: "stop", reason: "max_tokens" },
        ],
      ]),
    );
    expect(result).toMatchObject({ ok: false, failure: "cut_off" });
    expect(result.detail).toContain(String(PROBE_MAX_TOKENS));
  });

  it("probeEntry marks a tool probe cut off at max_tokens before its call as cut_off", async () => {
    const result = await probeEntry(
      toolEntry,
      scriptedProvider([
        [
          { type: "reasoning_delta", text: "I should call the tool" },
          { type: "stop", reason: "max_tokens" },
        ],
      ]),
      { kind: "tool" },
    );
    expect(result).toMatchObject({ ok: false, failure: "cut_off" });
  });

  it("probeEntry still passes an answer that arrived before the token limit", async () => {
    const result = await probeEntry(
      entry,
      scriptedProvider([
        [
          { type: "text_delta", text: "ready" },
          { type: "stop", reason: "max_tokens" },
        ],
      ]),
    );
    expect(result).toMatchObject({ ok: true, failure: null });
  });

  it("probeEntry passes a tool probe that calls record_number with n = 7", async () => {
    const result = await probeEntry(
      toolEntry,
      scriptedProvider([toolTurn("record_number", { n: 7 })]),
      { kind: "tool" },
    );
    expect(result).toMatchObject({ kind: "tool", ok: true });
  });

  it("probeEntry fails a tool probe with the wrong arguments as invalid_tool_call", async () => {
    const result = await probeEntry(
      toolEntry,
      scriptedProvider([toolTurn("record_number", { n: "seven" })]),
      { kind: "tool" },
    );
    expect(result.failure).toBe("invalid_tool_call");
  });

  it("probeEntry classifies 429, 410, 401 and a timeout", async () => {
    expect(
      (await probeEntry(entry, throwingProvider(new RateLimitedError(provider.id, 30_000))))
        .failure,
    ).toBe("rate_limited");
    expect((await probeEntry(entry, throwingProvider(httpError(410)))).failure).toBe("unavailable");
    expect((await probeEntry(entry, throwingProvider(httpError(401)))).failure).toBe(
      "client_error",
    );
    expect(
      (await probeEntry(entry, throwingProvider(new ProviderTimeoutError(provider.id, 20_000))))
        .failure,
    ).toBe("timeout");
  });

  it("probeEntry redacts a key echoed in an error body", async () => {
    const key = ["nvapi-", "AbC123xyz456"].join("");
    const result = await probeEntry(
      entry,
      throwingProvider(httpError(401, `Incorrect API key provided: ${key}`)),
    );
    expect(result.detail).not.toContain(key);
    expect(result.detail).toContain("[redacted]");
    expect(result.detail?.length ?? 0).toBeLessThanOrEqual(200);
  });

  it("probeEntry redacts a known secret and cuts a long detail to 200 characters", async () => {
    const secret = ["plain", "token", "value"].join("-");
    const result = await probeEntry(
      entry,
      throwingProvider(httpError(503, `upstream said ${secret} ${"x".repeat(400)}`)),
      { secrets: [secret] },
    );
    expect(result.failure).toBe("unavailable");
    expect(result.detail).not.toContain(secret);
    expect(result.detail?.length).toBe(200);
  });

  it("probeEntry sends the text probe with the entry's quirks, effort and probe timeouts", async () => {
    const scripted = scriptedProvider([textTurn("ready")]);
    await probeEntry(entry, scripted);
    expect(scripted.requests[0]).toMatchObject({
      model: "free-text",
      system: "Reply with one word.",
      messages: [{ role: "user", content: "Say ready." }],
      maxTokens: PROBE_MAX_TOKENS,
      quirks: ["q-1"],
      reasoningEffort: "low",
    });
    expect(scripted.requests[0]?.tools).toBeUndefined();
    expect(scripted.options[0]?.timeouts).toEqual(PROBE_TIMEOUTS);
  });

  it("probeEntry sends one record_number tool with the probe budget for a tool probe", async () => {
    const scripted = scriptedProvider([toolTurn("record_number", { n: 7 })]);
    await probeEntry(toolEntry, scripted, { kind: "tool" });
    const request = scripted.requests[0];
    expect(request?.maxTokens).toBe(PROBE_MAX_TOKENS);
    expect(request?.messages).toEqual([
      { role: "user", content: "Call record_number with n = 7." },
    ]);
    expect(request?.tools?.map((tool) => tool.name)).toEqual(["record_number"]);
  });

  it("probeEntry measures the first token at the first text or tool delta", async () => {
    const result = await probeEntry(entry, scriptedProvider([textTurn("ready")]), {
      now: clock(1_000, 1_250, 1_900),
    });
    expect(result).toMatchObject({ firstTokenMs: 250, latencyMs: 900 });
  });

  it("probeEntry fails a text answer without the word ready as wrong_answer", async () => {
    const result = await probeEntry(entry, scriptedProvider([textTurn("Hello there")]));
    expect(result).toMatchObject({ ok: false, failure: "wrong_answer" });
  });

  it("probeEntry fails a tool probe answered in text as invalid_tool_call", async () => {
    const result = await probeEntry(toolEntry, scriptedProvider([textTurn("n is 7")]), {
      kind: "tool",
    });
    expect(result.failure).toBe("invalid_tool_call");
  });

  it("probeEntry fails a tool call with n other than 7 as wrong_answer", async () => {
    const result = await probeEntry(
      toolEntry,
      scriptedProvider([toolTurn("record_number", { n: 8 })]),
      { kind: "tool" },
    );
    expect(result.failure).toBe("wrong_answer");
  });

  it("probeEntry treats an in-band error stop as unavailable", async () => {
    const result = await probeEntry(
      entry,
      scriptedProvider([[{ type: "stop", reason: "error", raw: "overloaded" }]]),
    );
    expect(result).toMatchObject({ ok: false, failure: "unavailable" });
  });

  it("probeEntry classifies a network error, no credit, 404 and 5xx", async () => {
    expect(
      (await probeEntry(entry, throwingProvider(new ProviderNetworkError(provider.id, "reset"))))
        .failure,
    ).toBe("network");
    expect(
      (await probeEntry(entry, throwingProvider(new CreditExhaustedError(provider.id)))).failure,
    ).toBe("client_error");
    expect((await probeEntry(entry, throwingProvider(httpError(404)))).failure).toBe("unavailable");
    expect((await probeEntry(entry, throwingProvider(httpError(502)))).failure).toBe("unavailable");
    expect((await probeEntry(entry, throwingProvider(httpError(422)))).failure).toBe(
      "client_error",
    );
  });
});
