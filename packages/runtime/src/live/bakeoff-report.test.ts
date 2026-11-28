import { describe, expect, it } from "vitest";

import { PROBE_FAILURES, type ProbeFailure } from "../health/probe";
import {
  emptyFailures,
  formatBakeoffReport,
  summariseBakeoff,
  type BakeoffAttempt,
  type BakeoffRow,
} from "./bakeoff-report";

const META = { date: "2026-11-28", rounds: 2, tasks: 4, commit: "abc1234" };

function row(model: string, score: number, failures: Partial<Record<ProbeFailure, number>> = {}) {
  return {
    provider: "nvidia",
    model,
    score,
    rounds: 2,
    medianFirstTokenMs: 1_234,
    failures: { ...emptyFailures(), ...failures },
  } satisfies BakeoffRow;
}

function attempt(overrides: Partial<BakeoffAttempt>): BakeoffAttempt {
  return {
    provider: "nvidia",
    model: "a",
    task: "reasoning",
    round: 1,
    firstTokenMs: 1_000,
    totalMs: 2_000,
    passed: true,
    score: 1,
    failure: null,
    note: "answer 37",
    ...overrides,
  };
}

describe("formatBakeoffReport", () => {
  it("formatBakeoffReport sorts by score and states its sample size", () => {
    const md = formatBakeoffReport([row("b", 0.5), row("a", 0.9)], META);
    expect(md).toContain("4 tasks x 2 rounds per model, commit abc1234");
    expect(md.indexOf("| nvidia | a |")).toBeLessThan(md.indexOf("| nvidia | b |"));
    expect(md).toContain("not a guarantee of availability");
  });

  it("formatBakeoffReport titles the report with its date and lists failures by kind", () => {
    const md = formatBakeoffReport([row("a", 0.25, { timeout: 2, rate_limited: 1 })], META);
    expect(md.split("\n")[0]).toBe("# Free model bake-off, 2026-11-28");
    expect(md).toContain("| nvidia | a | 0.250 | 1.2 s | rate_limited 1, timeout 2 |");
    expect(md).toContain(
      "Measured on the owner's keys; scores are not a guarantee of availability.",
    );
  });

  it("formatBakeoffReport says so when no model was reachable", () => {
    const md = formatBakeoffReport([], META);
    expect(md).toContain("No free model was reachable");
    expect(md).not.toContain("| Provider |");
  });

  it("formatBakeoffReport shows a model that never answered with no first-token time", () => {
    const md = formatBakeoffReport([{ ...row("a", 0), medianFirstTokenMs: null }], META);
    expect(md).toContain("| nvidia | a | 0.000 | no answer | none |");
  });
});

describe("summariseBakeoff", () => {
  it("averages each model's task scores, counts failures and takes the median first token", () => {
    const rows = summariseBakeoff(
      [
        attempt({ task: "reasoning", score: 1, firstTokenMs: 900 }),
        attempt({ task: "reasoning", round: 2, score: 0, failure: "wrong_answer", passed: false }),
        attempt({ task: "tools", score: 0.5, firstTokenMs: 3_000 }),
        attempt({
          task: "tools",
          round: 2,
          score: 0,
          failure: "timeout",
          passed: false,
          firstTokenMs: null,
        }),
        attempt({ model: "b", task: "reasoning", score: 1 }),
      ],
      ["reasoning", "tools"],
      2,
    );
    expect(rows).toEqual([
      {
        provider: "nvidia",
        model: "a",
        score: (0.5 + 0.25) / 2,
        rounds: 2,
        medianFirstTokenMs: 1_000,
        failures: { ...emptyFailures(), wrong_answer: 1, timeout: 1 },
      },
      {
        provider: "nvidia",
        model: "b",
        score: (1 + 0) / 2,
        rounds: 2,
        medianFirstTokenMs: 1_000,
        failures: emptyFailures(),
      },
    ]);
  });

  it("emptyFailures has a zero for every probe failure", () => {
    expect(Object.keys(emptyFailures())).toEqual([...PROBE_FAILURES]);
    expect(Object.values(emptyFailures()).every((count) => count === 0)).toBe(true);
  });
});
