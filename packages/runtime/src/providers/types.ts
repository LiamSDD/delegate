import { z } from "zod";

export interface ToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export const IMAGE_INPUT_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export type ImageInputMediaType = (typeof IMAGE_INPUT_MEDIA_TYPES)[number];

export interface ImageInput {
  mediaType: ImageInputMediaType;
  base64: string;
}

export const IMAGE_INPUT_TOKENS = 1_600;

export type ChatMessage =
  | { role: "user"; content: string; images?: readonly ImageInput[] }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ToolCall[];
      reasoning?: string;
      reasoningSignature?: string;
    }
  | { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean };

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodType;
}

export const QUIRK_JSON_OBJECT = "json-object";

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; name: string; schema: z.ZodType };

export interface ModelRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  tools?: ToolDefinition[];
  responseFormat?: ResponseFormat;
  temperature?: number;
  quirks?: readonly string[];
  reasoningEffort?: EffortLevel;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const STOP_REASONS = [
  "end",
  "tool_use",
  "max_tokens",
  "refusal",
  "pause_turn",
  "error",
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export type ModelStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  | { type: "reasoning_signature"; signature: string }
  | { type: "tool_call_delta"; index: number; id?: string; name?: string; argumentsDelta: string }
  | { type: "tool_call_complete"; call: ToolCall }
  | { type: "usage"; usage: TokenUsage; estimated?: boolean }
  | { type: "stop"; reason: StopReason; raw?: string };

export interface CallTimeouts {
  firstTokenMs: number;
  totalMs: number;
}

export interface StreamOptions {
  signal?: AbortSignal;
  timeouts?: CallTimeouts;
}

export function requestImages(messages: readonly ChatMessage[]): number {
  let count = 0;
  for (const message of messages) if (message.role === "user") count += message.images?.length ?? 0;
  return count;
}

export interface ModelProvider {
  readonly id: string;
  stream(request: ModelRequest, options?: StreamOptions): AsyncIterable<ModelStreamEvent>;
}

export class ProviderError extends Error {
  constructor(
    readonly providerId: string,
    message: string,
  ) {
    super(`${providerId}: ${message}`);
  }
}

export class CreditExhaustedError extends ProviderError {
  override readonly name = "CreditExhaustedError";
  constructor(providerId: string, detail = "the account has no credit left") {
    super(providerId, detail);
  }
}

const CREDIT_CODES = new Set([
  "enforced_spend_limit_reached",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "insufficient_quota",
  "billing_error",
]);

function creditMarkers(body: unknown): string[] {
  if (typeof body !== "object" || body === null) return [];
  const error = (body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return [];
  const { type, code, details } = error as { type?: unknown; code?: unknown; details?: unknown };
  const detailCode =
    typeof details === "object" && details !== null
      ? (details as { error_code?: unknown }).error_code
      : undefined;
  return [type, code, detailCode].filter((value): value is string => typeof value === "string");
}

export function classifyCredit(status: number, body: unknown): "no_credit" | null {
  if (status === 402) return "no_credit";
  if (status !== 429) return null;
  return creditMarkers(body).some((marker) => CREDIT_CODES.has(marker)) ? "no_credit" : null;
}

export function parseErrorBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export class RateLimitedError extends ProviderError {
  override readonly name = "RateLimitedError";
  constructor(
    providerId: string,
    readonly retryAfterMs?: number,
  ) {
    super(
      providerId,
      retryAfterMs === undefined ? "rate limited" : `rate limited, retry after ${retryAfterMs} ms`,
    );
  }
}

export class ProviderHttpError extends ProviderError {
  override readonly name = "ProviderHttpError";
  constructor(
    providerId: string,
    readonly status: number,
    readonly bodySnippet: string,
  ) {
    super(providerId, `HTTP ${status}`);
  }
}

export class ProviderTimeoutError extends ProviderError {
  override readonly name = "ProviderTimeoutError";
  constructor(
    providerId: string,
    readonly timeoutMs: number,
  ) {
    super(providerId, `no response within ${timeoutMs} ms`);
  }
}

export class ProviderNetworkError extends ProviderError {
  override readonly name = "ProviderNetworkError";
}

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export function parseRetryAfter(headers: Headers, now: number): number | undefined {
  const milliseconds = headers.get("retry-after-ms");
  if (milliseconds !== null && /^\d+(\.\d+)?$/.test(milliseconds.trim())) {
    return Math.ceil(Number(milliseconds));
  }
  const value = headers.get("retry-after");
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.ceil(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}
