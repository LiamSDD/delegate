import { z } from "zod";

import { redactSecrets } from "../redact";
import { ProviderAuthError, sentSecrets, type ProviderAuth } from "./auth";
import { SseLimitError, SseTimeoutError, parseSse, readBoundedText } from "./sse";
import {
  classifyCredit,
  CreditExhaustedError,
  parseErrorBody,
  ProviderHttpError,
  ProviderNetworkError,
  ProviderTimeoutError,
  RateLimitedError,
  parseRetryAfter,
  toJsonSchema,
  type ChatMessage,
  type ModelProvider,
  type ModelRequest,
  type ModelStreamEvent,
  type StreamOptions,
  type TokenUsage,
} from "./types";

export interface OpenAIResponsesOptions {
  id: string;
  baseUrl: string;
  auth: ProviderAuth;
  organization?: string;
  project?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
}

const ERROR_BODY_MAX_BYTES = 4096;
const ERROR_SNIPPET_CHARS = 300;

function toInput(messages: readonly ChatMessage[]): Record<string, unknown>[] {
  return messages.flatMap((message): Record<string, unknown>[] => {
    switch (message.role) {
      case "user":
        return message.images === undefined || message.images.length === 0
          ? [{ role: "user", content: message.content }]
          : [
              {
                role: "user",
                content: [
                  ...message.images.map((image) => ({
                    type: "input_image",
                    image_url: `data:${image.mediaType};base64,${image.base64}`,
                  })),
                  { type: "input_text", text: message.content },
                ],
              },
            ];
      case "tool":
        return [
          { type: "function_call_output", call_id: message.toolCallId, output: message.content },
        ];
      case "assistant":
        return [
          ...(message.content === "" ? [] : [{ role: "assistant", content: message.content }]),
          ...(message.toolCalls ?? []).map((call) => ({
            type: "function_call",
            call_id: call.id,
            name: call.name,
            arguments: call.argumentsJson,
          })),
        ];
    }
  });
}

export function toResponsesBody(request: ModelRequest, model: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    instructions: request.system,
    input: toInput(request.messages),
    max_output_tokens: request.maxTokens,
    stream: true,
    store: false,
    reasoning: { effort: request.reasoningEffort ?? "medium" },
  };
  if (request.tools !== undefined && request.tools.length > 0) {
    body.tools = request.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: toJsonSchema(tool.inputSchema),
      strict: true,
    }));
    body.tool_choice = "auto";
  }
  if (request.responseFormat?.type === "json_schema")
    body.text = {
      format: {
        type: "json_schema",
        name: request.responseFormat.name,
        schema: toJsonSchema(request.responseFormat.schema),
        strict: true,
      },
    };
  else if (request.responseFormat?.type === "json_object")
    body.text = { format: { type: "json_object" } };
  return body;
}

const UsageSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  input_tokens_details: z
    .object({ cached_tokens: z.number().int().nonnegative().nullish() })
    .nullish(),
});

const FunctionCallItemSchema = z.object({
  type: z.literal("function_call"),
  call_id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.string(),
});

const EventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("response.output_text.delta"), delta: z.string() }),
  z.object({ type: z.literal("response.refusal.delta"), delta: z.string() }),
  z.object({ type: z.literal("response.reasoning_summary_text.delta"), delta: z.string() }),
  z.object({
    type: z.literal("response.output_item.added"),
    output_index: z.number().int().nonnegative(),
    item: z.looseObject({ type: z.string() }),
  }),
  z.object({
    type: z.literal("response.function_call_arguments.delta"),
    output_index: z.number().int().nonnegative(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("response.output_item.done"),
    output_index: z.number().int().nonnegative(),
    item: z.looseObject({ type: z.string() }),
  }),
  z.object({
    type: z.literal("response.completed"),
    response: z.object({ usage: UsageSchema.nullish() }),
  }),
  z.object({
    type: z.literal("response.incomplete"),
    response: z.object({
      usage: UsageSchema.nullish(),
      incomplete_details: z.object({ reason: z.string() }).nullish(),
    }),
  }),
  z.object({
    type: z.literal("response.failed"),
    response: z.object({ error: z.object({ code: z.string().nullish() }).nullish() }),
  }),
  z.object({ type: z.literal("error"), code: z.string().nullish() }),
]);

function toUsage(usage: z.infer<typeof UsageSchema> | null | undefined): TokenUsage | undefined {
  if (usage === null || usage === undefined) return undefined;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.input_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: 0,
  };
}

export function createOpenAIResponsesProvider(options: OpenAIResponsesOptions): ModelProvider {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
  const totalTimeoutMs = options.totalTimeoutMs ?? 600_000;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/responses`;

  async function open(
    request: ModelRequest,
    streamOptions: StreamOptions | undefined,
    sent: Set<string>,
  ): Promise<Response> {
    const headersTimeoutMs = streamOptions?.timeouts?.firstTokenMs ?? timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, headersTimeoutMs);
    const signal =
      streamOptions?.signal === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, streamOptions.signal]);
    const body = JSON.stringify(toResponsesBody(request, request.model));
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    if (options.organization !== undefined && options.organization !== "")
      headers["openai-organization"] = options.organization;
    if (options.project !== undefined && options.project !== "")
      headers["openai-project"] = options.project;
    try {
      const signed = await options.auth.headers({ method: "POST", url, body });
      for (const secret of sentSecrets(Object.values(signed))) sent.add(secret);
      Object.assign(headers, signed);
      return await fetchImpl(url, { method: "POST", headers, body, redirect: "error", signal });
    } catch (error) {
      if (error instanceof ProviderAuthError)
        throw new ProviderHttpError(
          options.id,
          error.status,
          redactSecrets(error.message, [...sent]),
        );
      if (controller.signal.aborted) throw new ProviderTimeoutError(options.id, headersTimeoutMs);
      if (streamOptions?.signal?.aborted === true) throw error;
      throw new ProviderNetworkError(
        options.id,
        error instanceof Error ? error.message : "request failed",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function* stream(
    request: ModelRequest,
    streamOptions?: StreamOptions,
  ): AsyncGenerator<ModelStreamEvent> {
    const startedAt = Date.now();
    const sent = new Set<string>();
    const response = await open(request, streamOptions, sent);
    if (!response.ok) {
      const text = (
        await readBoundedText(response.body, ERROR_BODY_MAX_BYTES, idleTimeoutMs)
      ).slice(0, ERROR_SNIPPET_CHARS);
      if (classifyCredit(response.status, parseErrorBody(text)) === "no_credit")
        throw new CreditExhaustedError(options.id);
      if (response.status === 429)
        throw new RateLimitedError(options.id, parseRetryAfter(response.headers, Date.now()));
      throw new ProviderHttpError(options.id, response.status, redactSecrets(text, [...sent]));
    }
    if (response.body === null)
      throw new ProviderHttpError(options.id, response.status, "empty body");

    const calls = new Map<number, { id: string; name: string; args: string; announced: boolean }>();
    let sawToolCall = false;
    const messages = parseSse(response.body, {
      idleTimeoutMs,
      totalTimeoutMs: Math.max(
        1,
        (streamOptions?.timeouts?.totalMs ?? totalTimeoutMs) - (Date.now() - startedAt),
      ),
    });

    try {
      for await (const message of messages) {
        if (message.data === "[DONE]") break;
        let json: unknown;
        try {
          json = JSON.parse(message.data);
        } catch {
          yield { type: "stop", reason: "error", raw: "invalid JSON chunk" };
          return;
        }
        const parsed = EventSchema.safeParse(json);
        if (!parsed.success) continue;
        const event = parsed.data;
        switch (event.type) {
          case "response.output_text.delta":
          case "response.refusal.delta":
            yield { type: "text_delta", text: event.delta };
            break;
          case "response.reasoning_summary_text.delta":
            yield { type: "reasoning_delta", text: event.delta };
            break;
          case "response.output_item.added": {
            const item = FunctionCallItemSchema.safeParse({ arguments: "", ...event.item });
            if (item.success)
              calls.set(event.output_index, {
                id: item.data.call_id,
                name: item.data.name,
                args: "",
                announced: false,
              });
            break;
          }
          case "response.function_call_arguments.delta": {
            const call = calls.get(event.output_index);
            if (call === undefined) break;
            call.args += event.delta;
            yield {
              type: "tool_call_delta",
              index: event.output_index,
              ...(call.announced ? {} : { id: call.id, name: call.name }),
              argumentsDelta: event.delta,
            };
            call.announced = true;
            break;
          }
          case "response.output_item.done": {
            const item = FunctionCallItemSchema.safeParse(event.item);
            if (!item.success) break;
            const call = calls.get(event.output_index);
            if (call !== undefined && !call.announced)
              yield {
                type: "tool_call_delta",
                index: event.output_index,
                id: item.data.call_id,
                name: item.data.name,
                argumentsDelta: item.data.arguments,
              };
            sawToolCall = true;
            yield {
              type: "tool_call_complete",
              call: {
                id: item.data.call_id,
                name: item.data.name,
                argumentsJson: item.data.arguments === "" ? "{}" : item.data.arguments,
              },
            };
            break;
          }
          case "response.completed": {
            const usage = toUsage(event.response.usage);
            if (usage !== undefined) yield { type: "usage", usage };
            yield sawToolCall
              ? { type: "stop", reason: "tool_use", raw: "completed" }
              : { type: "stop", reason: "end", raw: "completed" };
            return;
          }
          case "response.incomplete": {
            const usage = toUsage(event.response.usage);
            if (usage !== undefined) yield { type: "usage", usage };
            const reason = event.response.incomplete_details?.reason ?? "incomplete";
            yield {
              type: "stop",
              reason:
                reason === "max_output_tokens"
                  ? "max_tokens"
                  : reason === "content_filter"
                    ? "refusal"
                    : "error",
              raw: reason,
            };
            return;
          }
          case "response.failed":
            yield { type: "stop", reason: "error", raw: event.response.error?.code ?? "failed" };
            return;
          case "error":
            yield { type: "stop", reason: "error", raw: event.code ?? "error" };
            return;
        }
      }
    } catch (error) {
      if (error instanceof SseTimeoutError)
        throw new ProviderTimeoutError(
          options.id,
          error.kind === "idle" ? idleTimeoutMs : totalTimeoutMs,
        );
      if (error instanceof SseLimitError) {
        yield { type: "stop", reason: "error", raw: "response exceeded size limit" };
        return;
      }
      throw error;
    }
    yield { type: "stop", reason: "error", raw: "stream ended without response.completed" };
  }

  return { id: options.id, stream };
}
