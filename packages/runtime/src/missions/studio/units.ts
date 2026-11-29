import {
  MAX_MODELS_PER_UNIT,
  STUDIO_BUDGETS,
  UNIT_ROUTING,
  UnitResultSchema,
  type BlockTarget,
  type ProductBrief,
  type SpecOp,
  type StudioStepId,
  type UnitFailureCode,
  type UnitKind,
  type UnitResult,
  canonicalJson,
} from "@delegate/studio";
import { sha256Hex, unitId } from "@delegate/studio/node";
import { type z } from "zod";

import { BudgetExceededError } from "../../budget";
import { RunAbortedError, type RunContext } from "../../agent/context";
import { type RunEmitter } from "../../agent/emitter";
import { ModelStreamError } from "../../agent/model-call";
import { StructuredOutputError, callStructured } from "../../agent/structured";
import { type RunEventDraft, type Usage } from "../../events";
import { NoModelAvailableError, estimatePromptTokens, type ModelRef } from "../../router";

export type StudioModelRole = "planner" | "worker" | "fast";
export type StudioBudgetMode = "create" | "change";

export function hashOf(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export function studioUnitId(input: {
  runKey: string;
  step: StudioStepId;
  kind: UnitKind;
  target?: BlockTarget;
  extra?: unknown;
  promptVersion: number;
}): string {
  return unitId({
    step: input.step,
    kind: input.kind,
    ...(input.target === undefined
      ? {}
      : {
          target: {
            pageId: input.target.pageId,
            ...(input.target.blockId === undefined ? {} : { blockId: input.target.blockId }),
          },
        }),
    inputHash: hashOf({ run: input.runKey, extra: input.extra ?? null }),
    promptVersion: input.promptVersion,
  });
}

export interface LoggedUsage {
  calls: number;
  tokens: number;
}

export function usageFromLog(events: readonly { type: string; payload: unknown }[]): LoggedUsage {
  let calls = 0;
  let tokens = 0;
  for (const event of events) {
    if (event.type !== "usage.updated") continue;
    const usage = event.payload as Usage;
    calls += 1;
    tokens += usage.inputTokens + usage.outputTokens;
  }
  return { calls, tokens };
}

export type CallPurpose = "build" | "fix";

export class CallLedger {
  private reserved = 0;
  private calls: number;
  private tokens: number;

  constructor(
    readonly mode: StudioBudgetMode,
    used: LoggedUsage,
  ) {
    this.calls = used.calls;
    this.tokens = used.tokens;
  }

  get used(): LoggedUsage {
    return { calls: this.calls, tokens: this.tokens };
  }

  private allowance(purpose: CallPurpose): number {
    const budget = STUDIO_BUDGETS[this.mode];
    return purpose === "fix" ? budget.modelCalls : budget.modelCalls - budget.fixReserve;
  }

  callsLeft(purpose: CallPurpose): number {
    return Math.max(0, this.allowance(purpose) - this.calls - this.reserved);
  }

  tokensLeft(): number {
    return Math.max(0, STUDIO_BUDGETS[this.mode].tokens - this.tokens);
  }

  reserve(purpose: CallPurpose, calls: number, tokens: number): (() => void) | null {
    if (this.callsLeft(purpose) < calls || this.tokensLeft() < tokens) return null;
    this.reserved += calls;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.reserved -= calls;
    };
  }

  record(usage: Usage): void {
    this.calls += 1;
    this.tokens += usage.inputTokens + usage.outputTokens;
  }
}

export type Acceptance =
  { ok: true; ops: SpecOp[]; brief?: ProductBrief } | { ok: false; code: UnitFailureCode };

export interface Fallback {
  ops: SpecOp[];
  brief?: ProductBrief;
}

export interface ModelUnit<T> {
  unitId: string;
  step: StudioStepId;
  kind: Exclude<UnitKind, "scaffold" | "user">;
  target?: BlockTarget;
  purpose: CallPurpose;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  accept: (value: T) => Acceptance;
  fallback: () => Fallback;
}

export interface LadderEnvironment {
  ctx: RunContext;
  ledger: CallLedger;
  final: boolean;
}

export function observed(emitter: RunEmitter, onUsage: (usage: Usage) => void): RunEmitter {
  const watch = (event: RunEventDraft) => {
    if (event.type === "usage.updated") onUsage(event.payload);
  };
  return {
    emit(event) {
      watch(event);
      return emitter.emit(event);
    },
    queue(event) {
      watch(event);
      emitter.queue(event);
    },
    flush: () => emitter.flush(),
    history: () => emitter.history(),
  };
}

function aborted(ctx: RunContext): boolean {
  return ctx.signal?.aborted === true;
}

function noNextModel(tier: number, error: unknown): boolean {
  return tier > 0 && error instanceof NoModelAvailableError && error.attempts.length === 0;
}

export function failureCode(error: unknown): UnitFailureCode {
  if (error instanceof StructuredOutputError) {
    if (error.issues === "refusal") return "refused";
    if (/cut off/i.test(error.issues)) return "truncated";
    if (/parseable JSON|answer was empty/i.test(error.issues)) return "no_json";
    return "schema_invalid";
  }
  if (error instanceof BudgetExceededError) return "budget_exhausted";
  if (error instanceof NoModelAvailableError || error instanceof ModelStreamError)
    return "model_unavailable";
  return "model_unavailable";
}

function settledDefault(
  unit: ModelUnit<unknown>,
  counts: { attempts: number; modelsTried: number },
  failures: UnitFailureCode[],
): UnitResult {
  const fallback = unit.fallback();
  return UnitResultSchema.parse({
    unitId: unit.unitId,
    step: unit.step,
    kind: unit.kind,
    ...(unit.target === undefined ? {} : { target: unit.target }),
    source: "default",
    attempts: counts.attempts,
    modelsTried: counts.modelsTried,
    failures: failures.slice(0, 8),
    ops: fallback.ops,
    ...(fallback.brief === undefined ? {} : { brief: fallback.brief }),
  });
}

export async function runModelUnit<T>(
  env: LadderEnvironment,
  unit: ModelUnit<T>,
): Promise<UnitResult> {
  const erased = unit as unknown as ModelUnit<unknown>;
  if (env.final) return settledDefault(erased, { attempts: 0, modelsTried: 0 }, ["deadline"]);
  const role = UNIT_ROUTING[unit.kind] as StudioModelRole;
  const failures: UnitFailureCode[] = [];
  let attempts = 0;
  let modelsTried = 0;
  let skip: ModelRef | undefined;
  const estimate = estimatePromptTokens({
    system: unit.system,
    messages: [{ role: "user", content: unit.user }],
    maxTokens: unit.maxTokens,
  });
  const reserveTokens = 2 * (estimate + unit.maxTokens);
  for (let tier = 0; tier < MAX_MODELS_PER_UNIT; tier += 1) {
    if (tier > 0 && skip === undefined) break;
    if (aborted(env.ctx)) throw new RunAbortedError();
    if (env.ctx.budget.remaining(unit.step).tokens < reserveTokens) {
      failures.push("budget_exhausted");
      break;
    }
    const release = env.ledger.reserve(unit.purpose, 2, reserveTokens);
    if (release === null) {
      failures.push("budget_exhausted");
      break;
    }
    const served: Usage[] = [];
    const ctx: RunContext = {
      ...env.ctx,
      emitter: observed(env.ctx.emitter, (usage) => {
        served.push(usage);
        env.ledger.record(usage);
      }),
    };
    try {
      const answer = await callStructured(ctx, {
        role,
        stepId: unit.step,
        system: unit.system,
        user: unit.user,
        schema: unit.schema,
        maxTokens: unit.maxTokens,
        ...(skip === undefined ? {} : { skip }),
      });
      const accepted = unit.accept(answer.value);
      const last = answer.calls.at(-1);
      if (accepted.ok && last !== undefined) {
        attempts += served.length;
        modelsTried += 1;
        return UnitResultSchema.parse({
          unitId: unit.unitId,
          step: unit.step,
          kind: unit.kind,
          ...(unit.target === undefined ? {} : { target: unit.target }),
          source: "model",
          attempts,
          modelsTried,
          servedBy: { provider: last.provider, model: last.model },
          failures: failures.slice(0, 8),
          ops: accepted.ops,
          ...(accepted.brief === undefined ? {} : { brief: accepted.brief }),
        });
      }
      failures.push(accepted.ok ? "schema_invalid" : accepted.code);
    } catch (error) {
      if (error instanceof RunAbortedError || aborted(env.ctx)) throw new RunAbortedError();
      if (!noNextModel(tier, error)) failures.push(failureCode(error));
    } finally {
      release();
    }
    attempts += served.length;
    const lastServed = served.at(-1);
    if (lastServed !== undefined) modelsTried += 1;
    skip =
      lastServed === undefined
        ? undefined
        : { provider: lastServed.provider, model: lastServed.model };
  }
  return settledDefault(erased, { attempts, modelsTried }, failures);
}

export function userUnit(input: { unitId: string; step: StudioStepId; ops: SpecOp[] }): UnitResult {
  return UnitResultSchema.parse({
    unitId: input.unitId,
    step: input.step,
    kind: "user",
    source: "user",
    attempts: 0,
    modelsTried: 0,
    failures: [],
    ops: input.ops,
  });
}
