import { describe, expect, it } from "vitest";

import {
  evaluateExpression,
  EXPR_STEP_BUDGET,
  expressionReferences,
  type ExprResult,
  type ExprRow,
} from "./expression";

const row: ExprRow = {
  id: "r1",
  values: {
    goal: 7,
    done: 4,
    today: true,
    name: "Read",
    start: "2026-11-01",
    end: "2026-11-26",
    missing: null,
    zero: 0,
    status: "Done",
  },
};
const rows: ExprRow[] = [
  row,
  {
    id: "r2",
    values: {
      goal: 7,
      done: 5,
      today: false,
      name: "Walk",
      start: "2026-11-20",
      end: "2026-11-21",
      missing: null,
      zero: 0,
      status: "To do",
    },
  },
  {
    id: "r3",
    values: {
      goal: 1,
      done: 0,
      today: true,
      name: "Call",
      start: "2026-10-01",
      end: "2026-10-01",
      missing: 3,
      zero: 0,
      status: "Done",
    },
  },
];

const ok = (value: string | number | boolean | null): ExprResult => ({ ok: true, value });
const no = (reason: "syntax" | "reference" | "type" | "budget"): ExprResult => ({
  ok: false,
  reason,
});

const CASES: readonly (readonly [string, ExprResult])[] = [
  ["1 + 2", ok(3)],
  ["2 * 3 + 4", ok(10)],
  ["2 * (3 + 4)", ok(14)],
  ["10 / 4", ok(2.5)],
  ["10 % 4", ok(2)],
  ["-3 + 5", ok(2)],
  ["--3", ok(3)],
  ["1.5 * 2", ok(3)],
  ["done / goal * 100", ok((4 / 7) * 100)],
  ["round(done / goal * 100)", ok(57)],
  ["round(done / goal, 2)", ok(0.57)],
  ["round(missing)", ok(null)],
  ["done / zero", ok(null)],
  ["done % zero", ok(null)],
  ["missing + 1", ok(null)],
  ["goal > done", ok(true)],
  ["goal >= 7", ok(true)],
  ["done < 4", ok(false)],
  ["done <= 4", ok(true)],
  ["done == 4", ok(true)],
  ["done = 4", ok(true)],
  ["done != 4", ok(false)],
  ['name == "Read"', ok(true)],
  ["name == 'Read'", ok(true)],
  ['"a" < "b"', ok(true)],
  ["missing > 1", ok(false)],
  ["missing == null", ok(true)],
  ["today and goal > 1", ok(true)],
  ["today && false", ok(false)],
  ["not today", ok(false)],
  ["!today or true", ok(true)],
  ["missing or true", ok(true)],
  ['name + " daily"', ok("Read daily")],
  ['"Goal: " + goal', ok("Goal: 7")],
  ['"x" + 0.1', ok("x0.1")],
  ["if(today, 1, 0)", ok(1)],
  ['if(done > 10, "lots", "few")', ok("few")],
  ["if(missing, 1, 2)", ok(2)],
  ["days_between(start, end)", ok(25)],
  ["days_between(end, start)", ok(-25)],
  ['days_between(start, "2026-02-30")', ok(null)],
  ["days_between(start, missing)", ok(null)],
  ["sum(done)", ok(9)],
  ["sum(missing)", ok(3)],
  ["count()", ok(3)],
  ["count(today)", ok(2)],
  ['count(status == "Done")', ok(2)],
  ["count(missing)", ok(1)],
  ["avg(goal)", ok(5)],
  ["avg(missing)", ok(3)],
  ["min(done)", ok(0)],
  ["max(done)", ok(5)],
  ["min(start)", ok("2026-10-01")],
  ["max(name)", ok("Walk")],
  ["min(3, 1, 2)", ok(1)],
  ["max(done, goal)", ok(7)],
  ["max(done, missing)", ok(null)],
  ["round(avg(done / goal) * 100)", ok(Math.round(((4 / 7 + 5 / 7 + 0) / 3) * 100))],
  ["sum(done) / count()", ok(3)],
  ["", no("syntax")],
  ["1 +", no("syntax")],
  ["(1 + 2", no("syntax")],
  ["1 + 2)", no("syntax")],
  ["1 2", no("syntax")],
  ["a < b < c", no("syntax")],
  ["name.length", no("syntax")],
  ["row.values", no("syntax")],
  ["name[0]", no("syntax")],
  ["this", no("reference")],
  ["constructor", no("reference")],
  ["__proto__", no("syntax")],
  ["toString()", no("reference")],
  ["constructor.constructor('return process')()", no("syntax")],
  ["eval('1')", no("reference")],
  ["Function('x')", no("syntax")],
  ["unknown", no("reference")],
  ["f(x)", no("reference")],
  ["sum(sum(done))", no("type")],
  ["sum(count())", no("type")],
  ["sum(done, goal)", no("type")],
  ["sum(name)", no("type")],
  ["if(1, 2, 3)", no("type")],
  ["if(true, 1)", no("type")],
  ["round(name)", no("type")],
  ["round(1, 9)", no("type")],
  ["name * 2", no("type")],
  ["today + 1", no("type")],
  ["name > 1", no("type")],
  ["today > false", no("type")],
  ["not name", no("type")],
  ["`x`", no("syntax")],
  ["1; 2", no("syntax")],
  ["x => x", no("syntax")],
  ['"unterminated', no("syntax")],
  ['"bad \\n escape"', no("syntax")],
  ["1e309", no("syntax")],
  ["(".repeat(40) + "1" + ")".repeat(40), no("budget")],
  ["1" + " + 1".repeat(700), no("budget")],
];

describe("the expression language", () => {
  it("has a table of at least 60 cases", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(60);
  });

  for (const [source, expected] of CASES)
    it(`${source.slice(0, 50)} → ${expected.ok ? JSON.stringify(expected.value) : expected.reason}`, () => {
      const result = evaluateExpression(source, row, rows);
      if (
        expected.ok &&
        typeof expected.value === "number" &&
        result.ok &&
        typeof result.value === "number"
      )
        expect(result.value).toBeCloseTo(expected.value, 9);
      else expect(result).toEqual(expected);
    });

  it("stops at its step budget on large inputs instead of running on", () => {
    const many: ExprRow[] = Array.from({ length: 5_000 }, (_, index) => ({
      id: `r${String(index)}`,
      values: { done: index },
    }));
    const started = performance.now();
    expect(
      evaluateExpression("sum(done * done + done) + sum(done)", { id: "x", values: {} }, many),
    ).toEqual(no("budget"));
    expect(performance.now() - started).toBeLessThan(200);
    expect(evaluateExpression("count()", { id: "x", values: {} }, many)).toEqual(ok(5_000));
    expect(evaluateExpression("1 + 1", row, rows, 2)).toEqual(no("budget"));
    expect(EXPR_STEP_BUDGET).toBeGreaterThan(1_000);
  });

  it("reads only the row's own fields, never inherited properties", () => {
    const bare: ExprRow = {
      id: "x",
      values: Object.create({ inherited: 1 }) as Record<string, number>,
    };
    expect(evaluateExpression("inherited", bare, [])).toEqual(no("reference"));
    expect(evaluateExpression("hasOwnProperty", bare, [])).toEqual(no("reference"));
  });

  it("never throws, whatever it is given", () => {
    for (const source of [
      "\u0000",
      "😀",
      "1".repeat(2_000),
      String.raw`\\`,
      "((((",
      "if(",
      "count(,)",
      ",",
      ")(",
    ])
      expect(() => evaluateExpression(source, row, rows)).not.toThrow();
    expect(evaluateExpression(42 as unknown as string, row, rows)).toEqual(no("syntax"));
  });

  it("lists the fields an expression reads", () => {
    expect(expressionReferences("if(goal > 0, round(done / goal * 100), 0)")).toEqual([
      "done",
      "goal",
    ]);
    expect(expressionReferences("name.length")).toBeNull();
  });
});
