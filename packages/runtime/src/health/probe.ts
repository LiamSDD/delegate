import { z } from "zod";

import { type ChainEntry } from "../models";
import {
  CreditExhaustedError,
  ProviderHttpError,
  ProviderNetworkError,
  ProviderTimeoutError,
  RateLimitedError,
  type CallTimeouts,
  type ModelProvider,
  type ModelRequest,
  type StopReason,
  type ToolCall,
} from "../providers/types";
import { redactSecrets } from "../redact";

export const PROBE_FAILURES = [
  "empty",
  "cut_off",
  "wrong_answer",
  "invalid_tool_call",
  "rate_limited",
  "unavailable",
  "client_error",
  "timeout",
  "network",
] as const;
export const ProbeFailureSchema = z.enum(PROBE_FAILURES);
export type ProbeFailure = z.infer<typeof ProbeFailureSchema>;

export const PROBE_KINDS = ["text", "tool"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];
export const PROBE_RESULT_KINDS = ["text", "tool", "catalogue"] as const;
export type ProbeResultKind = (typeof PROBE_RESULT_KINDS)[number];

export const PROBE_DETAIL_MAX = 200;

export const ProbeResultSchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  kind: z.enum(PROBE_RESULT_KINDS),
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  firstTokenMs: z.number().int().nonnegative().nullable(),
  failure: ProbeFailureSchema.nullable(),
  detail: z.string().max(PROBE_DETAIL_MAX).nullable(),
  probedAt: z.iso.datetime({ offset: true }),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export const PROBE_TIMEOUTS: CallTimeouts = { firstTokenMs: 20_000, totalMs: 45_000 };
export const PROBE_MAX_TOKENS = 512;

export const PROBE_TOOL_NAME = "record_number";
const PROBE_NUMBER = 7;
const RecordNumberSchema = z.strictObject({ n: z.number().int() });

export interface ProbeOptions {
  kind?: ProbeKind;
  now?: () => number;
  timeouts?: CallTimeouts;
  secrets?: readonly string[];
  signal?: AbortSignal;
}

interface Outcome {
  failure: ProbeFailure | null;
  detail: string | null;
}

function probeBudget(entry: ChainEntry): number {
  return Math.min(PROBE_MAX_TOKENS, entry.maxOutputTokens ?? PROBE_MAX_TOKENS);
}

function probeRequest(entry: ChainEntry, kind: ProbeKind): ModelRequest {
  const shape = {
    model: entry.model,
    quirks: entry.quirks,
    maxTokens: probeBudget(entry),
    ...(entry.reasoningEffort === undefined ? {} : { reasoningEffort: entry.reasoningEffort }),
  };
  if (kind === "text")
    return {
      ...shape,
      system: "Reply with one word.",
      messages: [{ role: "user", content: "Say ready." }],
    };
  return {
    ...shape,
    system: "Use the tool you are given.",
    messages: [{ role: "user", content: `Call ${PROBE_TOOL_NAME} with n = ${PROBE_NUMBER}.` }],
    tools: [
      {
        name: PROBE_TOOL_NAME,
        description: "Record one integer.",
        inputSchema: z.object({ n: z.number().int() }),
      },
    ],
  };
}

function parseArguments(argumentsJson: string): unknown {
  try {
    return JSON.parse(argumentsJson) as unknown;
  } catch {
    return undefined;
  }
}

function judgeText(text: string): Outcome {
  if (text.trim() === "") return { failure: "empty", detail: "no text in the answer" };
  if (/\bready\b/i.test(text)) return { failure: null, detail: null };
  return { failure: "wrong_answer", detail: `answered: ${text.trim()}` };
}

function judgeTool(calls: readonly ToolCall[], text: string): Outcome {
  const call = calls[0];
  if (call === undefined)
    return text.trim() === ""
      ? { failure: "empty", detail: "no tool call and no text in the answer" }
      : { failure: "invalid_tool_call", detail: `answered in text: ${text.trim()}` };
  if (call.name !== PROBE_TOOL_NAME)
    return { failure: "invalid_tool_call", detail: `called ${call.name}` };
  const parsed = RecordNumberSchema.safeParse(parseArguments(call.argumentsJson));
  if (!parsed.success)
    return { failure: "invalid_tool_call", detail: `arguments: ${call.argumentsJson}` };
  if (parsed.data.n !== PROBE_NUMBER)
    return { failure: "wrong_answer", detail: `called with n = ${parsed.data.n}` };
  return { failure: null, detail: null };
}

function cutOff(outcome: Outcome, stop: StopReason | undefined, budget: number): Outcome {
  if (outcome.failure === null || stop !== "max_tokens") return outcome;
  return {
    failure: "cut_off",
    detail: `stopped at the ${String(budget)}-token limit before answering`,
  };
}

function classifyHttp(error: ProviderHttpError): ProbeFailure {
  if (error.status === 429) return "rate_limited";
  if (error.status === 408) return "timeout";
  if (error.status === 404 || error.status === 410 || error.status >= 500) return "unavailable";
  return "client_error";
}

function classifyError(error: unknown): Outcome {
  if (error instanceof RateLimitedError) return { failure: "rate_limited", detail: error.message };
  if (error instanceof CreditExhaustedError)
    return { failure: "client_error", detail: error.message };
  if (error instanceof ProviderHttpError)
    return {
      failure: classifyHttp(error),
      detail: `HTTP ${error.status}: ${error.bodySnippet}`,
    };
  if (error instanceof ProviderTimeoutError) return { failure: "timeout", detail: error.message };
  if (error instanceof ProviderNetworkError) return { failure: "network", detail: error.message };
  return {
    failure: "network",
    detail: error instanceof Error ? error.message : "the call failed",
  };
}

export function classifyProbeError(error: unknown): { failure: ProbeFailure; detail: string } {
  const outcome = classifyError(error);
  return {
    failure: outcome.failure ?? "network",
    detail: outcome.detail ?? "the call failed",
  };
}

export function cleanDetail(detail: string | null, secrets: readonly string[]): string | null {
  if (detail === null) return null;
  return redactSecrets(detail.replace(/\s+/g, " "), secrets).slice(0, PROBE_DETAIL_MAX);
}

export async function probeEntry(
  entry: ChainEntry,
  provider: ModelProvider,
  options: ProbeOptions = {},
): Promise<ProbeResult> {
  const kind = options.kind ?? "text";
  const now = options.now ?? Date.now;
  const startedAt = now();
  let firstTokenAt: number | null = null;
  let text = "";
  const calls: ToolCall[] = [];
  let outcome: Outcome;
  try {
    let inBandError: string | undefined;
    let stop: StopReason | undefined;
    for await (const event of provider.stream(probeRequest(entry, kind), {
      timeouts: options.timeouts ?? PROBE_TIMEOUTS,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })) {
      if (
        firstTokenAt === null &&
        (event.type === "text_delta" ||
          event.type === "tool_call_delta" ||
          event.type === "tool_call_complete")
      )
        firstTokenAt = now();
      if (event.type === "text_delta") text += event.text;
      if (event.type === "tool_call_complete") calls.push(event.call);
      if (event.type === "stop") stop = event.reason;
      if (event.type === "stop" && event.reason === "error")
        inBandError = event.raw ?? "the provider stopped with an error";
    }
    outcome =
      inBandError !== undefined
        ? { failure: "unavailable", detail: inBandError }
        : cutOff(
            kind === "text" ? judgeText(text) : judgeTool(calls, text),
            stop,
            probeBudget(entry),
          );
  } catch (error) {
    outcome = classifyError(error);
  }
  const finishedAt = now();
  return ProbeResultSchema.parse({
    provider: entry.provider.id,
    model: entry.model,
    kind,
    ok: outcome.failure === null,
    latencyMs: Math.max(0, Math.round(finishedAt - startedAt)),
    firstTokenMs: firstTokenAt === null ? null : Math.max(0, Math.round(firstTokenAt - startedAt)),
    failure: outcome.failure,
    detail: cleanDetail(outcome.detail, options.secrets ?? []),
    probedAt: new Date(finishedAt).toISOString(),
  });
}
