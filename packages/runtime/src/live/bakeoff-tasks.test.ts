import { describe, expect, it } from "vitest";

import { RateLimitedError } from "../providers/types";
import { scriptedProvider, textTurn, toolTurn } from "../testing/fakes";
import {
  ALL_TASKS,
  callModel,
  grade,
  REASONING_ANSWER,
  selectedTasks,
  type BakeoffJudge,
  type CallOutcome,
} from "./bakeoff-tasks";

const MODEL = { model: "fake-worker", quirks: [] };
const TIMEOUTS = { firstTokenMs: 1_000, totalMs: 2_000 };

function outcome(overrides: Partial<CallOutcome>): CallOutcome {
  return { text: "", toolCalls: [], firstTokenMs: 10, totalMs: 20, ...overrides };
}

const call = (name: string, args: unknown) => ({
  id: name,
  name,
  argumentsJson: JSON.stringify(args),
});

describe("bake-off tasks", () => {
  it("selectedTasks keeps the requested tasks in their fixed order", () => {
    expect(selectedTasks(undefined)).toEqual([...ALL_TASKS]);
    expect(selectedTasks("reasoning,tools,nope")).toEqual(["tools", "reasoning"]);
  });

  it("grades the reasoning task against its fixed answer", async () => {
    expect(
      await grade("reasoning", outcome({ text: `{"answer": ${String(REASONING_ANSWER)}}` }), []),
    ).toMatchObject({ passed: true, score: 1, failure: null });
    expect(await grade("reasoning", outcome({ text: '{"answer": 1}' }), [])).toMatchObject({
      passed: false,
      failure: "wrong_answer",
    });
    expect(await grade("reasoning", outcome({ text: "" }), [])).toMatchObject({
      failure: "empty",
    });
  });

  it("grades the tools task on both calls and penalises the extra tool", async () => {
    const weather = call("get_weather", { city: "Lisbon" });
    const currency = call("convert_currency", { amount: 250, from: "eur", to: "USD" });
    expect(await grade("tools", outcome({ toolCalls: [weather, currency] }), [])).toMatchObject({
      passed: true,
      score: 1,
      failure: null,
    });
    expect(
      await grade("tools", outcome({ toolCalls: [weather, call("get_time", {})] }), []),
    ).toMatchObject({ passed: false, score: 0.25, failure: "invalid_tool_call" });
  });

  it("grades the extraction task by verbatim quotes", async () => {
    const facts = [
      { claim: "a", quote: "140 refrigerated trucks" },
      { claim: "b", quote: "founded in 1987 in Rotterdam" },
      { claim: "c", quote: "made up quote" },
    ];
    expect(
      await grade("extraction", outcome({ text: JSON.stringify({ facts }) }), []),
    ).toMatchObject({ passed: false, score: 2 / 3, failure: "wrong_answer" });
  });

  it("grades the write-up with the first judge that answers in shape", async () => {
    const writeup = { title: "t", workflow: "w", automation: "a", evidence: ["e"] };
    const judges: BakeoffJudge[] = [
      { name: "broken", call: () => Promise.resolve(outcome({ text: "no json" })) },
      {
        name: "judge-b",
        call: () => Promise.resolve(outcome({ text: '{"specificity":5,"grounding":4}' })),
      },
    ];
    const graded = await grade("writeup", outcome({ text: JSON.stringify(writeup) }), judges);
    expect(graded).toMatchObject({ passed: true, score: 0.9 });
    expect(graded.note).toContain("judge-b");
  });

  it("an error outcome scores 0 with its failure", async () => {
    expect(
      await grade("tools", outcome({ error: "429", failure: "rate_limited" }), []),
    ).toMatchObject({ passed: false, score: 0, failure: "rate_limited" });
  });

  it("callModel collects text and tool calls and classifies a thrown error", async () => {
    const provider = scriptedProvider("fake", [
      textTurn("hello"),
      toolTurn([{ id: "1", name: "get_time", args: {} }]),
    ]);
    expect(
      await callModel(provider, MODEL, { system: "s", messages: [], maxTokens: 8 }, TIMEOUTS),
    ).toMatchObject({ text: "hello", toolCalls: [] });
    expect(
      (await callModel(provider, MODEL, { system: "s", messages: [], maxTokens: 8 }, TIMEOUTS))
        .toolCalls,
    ).toHaveLength(1);
    const key = ["gsk_", "abcdefghijklmnopqrstuvwx"].join("");
    const limited = scriptedProvider("fake", () => {
      throw new RateLimitedError("fake", 1_000);
    });
    const failing = scriptedProvider("fake", () => {
      throw new Error(`bad key ${key}`);
    });
    expect(
      await callModel(limited, MODEL, { system: "s", messages: [], maxTokens: 8 }, TIMEOUTS),
    ).toMatchObject({ failure: "rate_limited" });
    const failed = await callModel(
      failing,
      MODEL,
      { system: "s", messages: [], maxTokens: 8 },
      TIMEOUTS,
      [key],
    );
    expect(failed).toMatchObject({ failure: "network" });
    expect(failed.error).not.toContain(key);
  });
});
