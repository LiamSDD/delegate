import { costMicroUsd, type BudgetAmount } from "../budget";
import { type ChainEntry, type ModelPrice } from "../models";
import { type EffortLevel } from "../providers/types";

export const DEEP_EFFORT_MIN_MAX_TOKENS = 64_000;
export const DEEP_EFFORT_STEP_DOWN: EffortLevel = "high";
export const PROMPT_ESTIMATE_MARGIN = 1.5;

const DEEP_EFFORTS: ReadonlySet<EffortLevel> = new Set(["xhigh", "max"]);

export interface OutputSizeInput {
  entry: Pick<ChainEntry, "provider" | "contextWindow" | "maxOutputTokens" | "reasoningEffort">;
  price: ModelPrice | null;
  promptTokens: number;
  maxTokens: number;
  spendable: BudgetAmount;
}

export interface SizedOutput {
  maxTokens: number;
  reasoningEffort?: EffortLevel;
  worstCase: BudgetAmount;
}

export function worstCaseCost(
  price: ModelPrice | null,
  promptTokens: number,
  maxTokens: number,
): BudgetAmount {
  const prompt = Math.ceil(promptTokens * PROMPT_ESTIMATE_MARGIN);
  const priced =
    price === null
      ? null
      : {
          ...price,
          inputUsdPerMTok: Math.max(price.inputUsdPerMTok, price.cacheWriteUsdPerMTok),
        };
  return {
    tokens: prompt + maxTokens,
    microUsd: costMicroUsd(priced, {
      inputTokens: prompt,
      outputTokens: maxTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
  };
}

function fits(cost: BudgetAmount, spendable: BudgetAmount): boolean {
  return cost.tokens <= spendable.tokens && cost.microUsd <= spendable.microUsd;
}

export function sizeOutput(input: OutputSizeInput): SizedOutput {
  const { entry, price, promptTokens, maxTokens, spendable } = input;
  const effort = entry.reasoningEffort;
  const asked: SizedOutput = {
    maxTokens,
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
    worstCase: worstCaseCost(price, promptTokens, maxTokens),
  };
  if (effort === undefined || !DEEP_EFFORTS.has(effort) || entry.provider.kind !== "anthropic")
    return asked;
  const deep = Math.min(
    DEEP_EFFORT_MIN_MAX_TOKENS,
    entry.maxOutputTokens ?? DEEP_EFFORT_MIN_MAX_TOKENS,
  );
  if (maxTokens >= deep) return asked;
  const raised = worstCaseCost(price, promptTokens, deep);
  if (promptTokens + deep <= entry.contextWindow && fits(raised, spendable))
    return { maxTokens: deep, reasoningEffort: effort, worstCase: raised };
  return { ...asked, reasoningEffort: DEEP_EFFORT_STEP_DOWN };
}
