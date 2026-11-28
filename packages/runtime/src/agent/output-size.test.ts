import { describe, expect, it } from "vitest";

import { type ChainEntry } from "../models";
import {
  DEEP_EFFORT_MIN_MAX_TOKENS,
  PROMPT_ESTIMATE_MARGIN,
  sizeOutput,
  worstCaseCost,
  type OutputSizeInput,
} from "./output-size";

const FABLE_PRICE = {
  inputUsdPerMTok: 8,
  outputUsdPerMTok: 40,
  cacheReadUsdPerMTok: 0.2,
  cacheWriteUsdPerMTok: 10,
};
const OPUS_PRICE = {
  inputUsdPerMTok: 4,
  outputUsdPerMTok: 20,
  cacheReadUsdPerMTok: 0.2,
  cacheWriteUsdPerMTok: 5,
};

function entry(overrides: Partial<ChainEntry> = {}): OutputSizeInput["entry"] {
  return {
    provider: {
      id: "anthropic",
      kind: "anthropic",
      keyless: false,
      terms: "byok",
      maxClassification: "confidential",
      dataPolicy: "own key",
    },
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    reasoningEffort: "max",
    ...overrides,
  };
}

const plenty = { tokens: 600_000, microUsd: 20_000_000 };

function sized(input: Partial<OutputSizeInput>) {
  return sizeOutput({
    entry: entry(),
    price: OPUS_PRICE,
    promptTokens: 2_000,
    maxTokens: 400,
    spendable: plenty,
    ...input,
  });
}

describe("worstCaseCost", () => {
  it("prices the whole output allowance and a padded prompt at the dearer input rate", () => {
    const prompt = Math.ceil(1_000 * PROMPT_ESTIMATE_MARGIN);
    expect(worstCaseCost(FABLE_PRICE, 1_000, 64_000)).toEqual({
      tokens: prompt + 64_000,
      microUsd: prompt * 10 + 64_000 * 40,
    });
    expect(worstCaseCost(null, 1_000, 64_000)).toEqual({ tokens: prompt + 64_000, microUsd: 0 });
  });
});

describe("sizeOutput", () => {
  it("leaves the call alone below xhigh", () => {
    for (const reasoningEffort of ["low", "medium", "high"] as const) {
      expect(sized({ entry: entry({ reasoningEffort }) })).toMatchObject({
        maxTokens: 400,
        reasoningEffort,
      });
    }
    const { reasoningEffort, ...withoutEffort } = entry();
    expect(reasoningEffort).toBe("max");
    const none = sized({ entry: withoutEffort });
    expect(none.maxTokens).toBe(400);
    expect(none.reasoningEffort).toBeUndefined();
  });

  it("gives xhigh and max 64K output tokens when the budget can pay for all of them", () => {
    for (const reasoningEffort of ["xhigh", "max"] as const) {
      const out = sized({ entry: entry({ reasoningEffort }) });
      expect(out).toMatchObject({ maxTokens: DEEP_EFFORT_MIN_MAX_TOKENS, reasoningEffort });
      expect(out.worstCase).toEqual(worstCaseCost(OPUS_PRICE, 2_000, DEEP_EFFORT_MIN_MAX_TOKENS));
    }
  });

  it("keeps a call-site allowance that is already larger", () => {
    expect(sized({ maxTokens: 100_000 })).toMatchObject({
      maxTokens: 100_000,
      reasoningEffort: "max",
    });
  });

  it("steps down to high and keeps the call-site allowance when the budget cannot pay for 64K", () => {
    const twoDollars = { tokens: 600_000, microUsd: 2_000_000 };
    const out = sized({ price: FABLE_PRICE, spendable: twoDollars });
    expect(out).toMatchObject({ maxTokens: 400, reasoningEffort: "high" });
    expect(out.worstCase.microUsd).toBeLessThanOrEqual(twoDollars.microUsd);
    expect(out.worstCase).toEqual(worstCaseCost(FABLE_PRICE, 2_000, 400));
  });

  it("raises only when the whole raised call fits, prompt included", () => {
    const deep = worstCaseCost(OPUS_PRICE, 2_000, DEEP_EFFORT_MIN_MAX_TOKENS);
    expect(sized({ spendable: { tokens: 600_000, microUsd: deep.microUsd } }).maxTokens).toBe(
      DEEP_EFFORT_MIN_MAX_TOKENS,
    );
    expect(sized({ spendable: { tokens: 600_000, microUsd: deep.microUsd - 1 } })).toMatchObject({
      maxTokens: 400,
      reasoningEffort: "high",
    });
  });

  it("holds an unpriced model to the tokens left in the run", () => {
    expect(
      sized({ price: null, spendable: { tokens: 50_000, microUsd: 2_000_000 } }),
    ).toMatchObject({ maxTokens: 400, reasoningEffort: "high" });
    expect(sized({ price: null, spendable: { tokens: 300_000, microUsd: 0 } }).maxTokens).toBe(
      DEEP_EFFORT_MIN_MAX_TOKENS,
    );
  });

  it("steps down when the raised call would not fit the model's context window", () => {
    expect(sized({ entry: entry({ contextWindow: 32_000 }), promptTokens: 2_000 })).toMatchObject({
      maxTokens: 400,
      reasoningEffort: "high",
    });
  });

  it("never raises past the model's own output cap", () => {
    expect(sized({ entry: entry({ maxOutputTokens: 32_000 }) }).maxTokens).toBe(32_000);
  });

  it("raises only on Anthropic, whose thinking counts toward max_tokens", () => {
    const other = entry({
      provider: { ...entry().provider, id: "other", kind: "openai-compatible" },
    });
    expect(sized({ entry: other })).toMatchObject({ maxTokens: 400, reasoningEffort: "max" });
  });
});
