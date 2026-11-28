import { costMicroUsd, priceFor, UnknownPriceError } from "../budget";
import { type ModelRole, type RoutingOrdering, type Usage } from "../events";
import { type ChainEntry, type ModelPrice } from "../models";
import { type StopReason, type ToolCall, type TokenUsage } from "../providers/types";
import {
  NoModelAvailableError,
  type ModelRef,
  type OpenOptions,
  type OutputCall,
  type OutputSize,
  type RoutedStream,
  type RouterRequest,
} from "../router";
import { RunAbortedError, type RunContext } from "./context";
import { sizeOutput } from "./output-size";

export const DEFAULT_RATE_LIMIT_PATIENCE_MS = 45_000;
const RATE_LIMIT_SLACK_MS = 50;

export interface QualityRequest {
  say: (text: string) => Promise<void>;
}

export interface ModelCallOptions {
  role: ModelRole;
  quality?: QualityRequest | undefined;
  stepId?: string | undefined;
  request: RouterRequest;
  onText?: (text: string) => void;
  onStreamEnd?: () => void;
  maxRateLimitWaitMs?: number;
  skip?: ModelRef;
}

export interface ModelCallResult {
  text: string;
  reasoning: string;
  toolCalls: ToolCall[];
  stopReason: StopReason;
  stopDetail?: string;
  usage: Usage;
  provider: string;
  model: string;
  entry: ChainEntry;
}

export class ModelStreamError extends Error {
  override readonly name = "ModelStreamError";
  constructor(
    readonly provider: string,
    readonly model: string,
    message: string,
  ) {
    super(`${provider}/${model}: ${message}`);
  }
}

export const RATE_LIMIT_BACKOFF_MS = 3_000;

function retryableWait(error: NoModelAvailableError, retry: number): number | undefined {
  const waits = error.attempts
    .filter((attempt) => attempt.reason === "rate_limited" || attempt.reason === "unhealthy")
    .map((attempt) => attempt.retryAfterMs ?? RATE_LIMIT_BACKOFF_MS * 2 ** retry);
  return waits.length === 0 ? undefined : Math.min(...waits);
}

export function modelLabel(entry: ChainEntry): string {
  return entry.displayName ?? entry.model;
}

export function waitingMessage(entry: ChainEntry): string {
  return `Waiting for ${modelLabel(entry)} (max quality, can take several minutes)`;
}

export function qualityNote(calls: readonly ModelCallResult[]): string | undefined {
  const served = calls.find((call) => !call.entry.interactive);
  return served === undefined ? undefined : `Max quality: ${modelLabel(served.entry)}`;
}

export function withQualityNote(summary: string, calls: readonly ModelCallResult[]): string {
  const note = qualityNote(calls);
  return note === undefined ? summary : `${summary} · ${note}`;
}

interface MaxQualityRouting {
  options: Pick<OpenOptions, "latency" | "leadWithOffline" | "offlineTimeouts" | "onAttempt">;
  announced: () => Promise<void>;
}

function maxQualityRouting(
  ctx: RunContext,
  quality: QualityRequest | undefined,
): MaxQualityRouting | undefined {
  const settings = ctx.quality;
  if (quality === undefined || settings?.mode !== "max") return undefined;
  let announcement: Promise<void> | undefined;
  return {
    options: {
      latency: "offline",
      leadWithOffline: true,
      offlineTimeouts: { firstTokenMs: settings.firstTokenMs, totalMs: settings.totalMs },
      onAttempt: (entry) => {
        if (entry.interactive || announcement !== undefined) return;
        announcement = quality.say(waitingMessage(entry)).catch(() => undefined);
      },
    },
    announced: () => announcement ?? Promise.resolve(),
  };
}

function entryPrice(ctx: RunContext, entry: ChainEntry): ModelPrice | null {
  return entry.credentialId === undefined
    ? priceFor(ctx.config, entry.provider.id, entry.model)
    : (entry.price ?? null);
}

function heldPrice(ctx: RunContext, entry: ChainEntry): ModelPrice | null {
  try {
    return entryPrice(ctx, entry);
  } catch (error) {
    if (error instanceof UnknownPriceError) return null;
    throw error;
  }
}

interface OutputHold {
  size: (entry: ChainEntry, call: OutputCall) => OutputSize;
  release: () => void;
}

function holdOutput(ctx: RunContext, stepId: string | undefined): OutputHold {
  let release: (() => void) | undefined;
  return {
    size: (entry, call) => {
      release?.();
      const { worstCase, ...size } = sizeOutput({
        entry,
        price: heldPrice(ctx, entry),
        ...call,
        spendable: ctx.budget.spendable(stepId),
      });
      release = ctx.budget.reserve(worstCase, stepId);
      return size;
    },
    release: () => {
      release?.();
      release = undefined;
    },
  };
}

async function openPatiently(
  ctx: RunContext,
  options: ModelCallOptions,
  hold: OutputHold,
): Promise<RoutedStream> {
  const patience = options.maxRateLimitWaitMs ?? DEFAULT_RATE_LIMIT_PATIENCE_MS;
  const max = maxQualityRouting(ctx, options.quality);
  let waited = 0;
  let retries = 0;
  for (;;) {
    if (ctx.signal?.aborted === true) throw new RunAbortedError();
    try {
      const routed = await ctx.router.open(options.role, options.request, {
        classification: ctx.classification,
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
        ...(options.skip === undefined ? {} : { skip: options.skip }),
        ...max?.options,
        sizeOutput: hold.size,
      });
      await max?.announced();
      return routed;
    } catch (error) {
      if (!(error instanceof NoModelAvailableError)) throw error;
      const wait = retryableWait(error, retries);
      retries += 1;
      if (wait === undefined || waited + wait > patience) throw error;
      await ctx.sleep(wait + RATE_LIMIT_SLACK_MS);
      waited += wait + RATE_LIMIT_SLACK_MS;
    }
  }
}

interface ServedBy {
  provider: string;
  model: string;
  role: ModelRole;
  ordering: RoutingOrdering;
  ownKey?: boolean;
}

function toUsage(usage: TokenUsage, estimated: boolean, served: ServedBy, cost: number): Usage {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    costMicroUsd: cost,
    provider: served.provider,
    model: served.model,
    ...(estimated ? { estimated: true } : {}),
    role: served.role,
    ordering: served.ordering,
    ...(served.ownKey === true ? { ownKey: true } : {}),
  };
}

export async function callModel(
  ctx: RunContext,
  options: ModelCallOptions,
): Promise<ModelCallResult> {
  const release = await ctx.gate.acquire(options.role);
  const hold = holdOutput(ctx, options.stepId);
  try {
    return await streamCall(ctx, options, hold);
  } finally {
    hold.release();
    release();
  }
}

async function streamCall(
  ctx: RunContext,
  options: ModelCallOptions,
  hold: OutputHold,
): Promise<ModelCallResult> {
  ctx.attributeTo(options.stepId);
  const routed = await openPatiently(ctx, options, hold);
  let text = "";
  let reasoning = "";
  const toolCalls: ToolCall[] = [];
  let tokenUsage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  let estimated = false;
  let stopReason: StopReason = "error";
  let stopDetail: string | undefined;
  try {
    for await (const event of routed.events) {
      switch (event.type) {
        case "text_delta":
          text += event.text;
          options.onText?.(event.text);
          break;
        case "reasoning_delta":
          reasoning += event.text;
          break;
        case "tool_call_complete":
          toolCalls.push(event.call);
          break;
        case "usage":
          tokenUsage = event.usage;
          estimated = event.estimated === true;
          break;
        case "stop":
          stopReason = event.reason;
          stopDetail = event.raw;
          break;
        case "tool_call_delta":
        case "reasoning_signature":
          break;
      }
    }
  } catch (error) {
    if (ctx.signal?.aborted === true) throw new RunAbortedError();
    throw new ModelStreamError(
      routed.provider,
      routed.model,
      error instanceof Error ? error.message : "stream failed",
    );
  }
  options.onStreamEnd?.();
  const cost = costMicroUsd(entryPrice(ctx, routed.entry), tokenUsage);
  const usage = toUsage(
    tokenUsage,
    estimated,
    {
      provider: routed.provider,
      model: routed.model,
      role: options.role,
      ordering: routed.ordering,
      ...(routed.entry.credentialId === undefined ? {} : { ownKey: true }),
    },
    cost,
  );
  await ctx.emitter.emit({
    runId: ctx.runId,
    type: "usage.updated",
    ...(options.stepId === undefined ? {} : { stepId: options.stepId }),
    payload: usage,
  });
  ctx.budget.charge(usage, options.stepId);
  return {
    text,
    reasoning,
    toolCalls,
    stopReason,
    ...(stopDetail === undefined ? {} : { stopDetail }),
    usage,
    provider: routed.provider,
    model: routed.model,
    entry: routed.entry,
  };
}
