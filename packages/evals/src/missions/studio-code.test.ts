import { describe, expect, it } from "vitest";

import { loadStudioCodeDataset, runScriptedStudioCodeCase, studioCodeEval } from "./studio-code";

const cases = loadStudioCodeDataset();

describe("studio-code eval dataset", () => {
  it("covers the briefs the plan asks for", () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
    expect(cases.map((evalCase) => evalCase.id)).toEqual(
      expect.arrayContaining([
        "counter",
        "todo-local-storage",
        "form-validation",
        "data-table",
        "vague-brief",
        "out-of-scope-marketplace",
        "hostile-brief",
        "first-output-fails",
      ]),
    );
    expect(studioCodeEval.runtimePrompts).toEqual(["codePlanner", "codeWriter", "codeFrameworks"]);
  });

  it.each(cases.map((evalCase) => [evalCase.id, evalCase] as const))(
    "%s passes every hard grader with the scripted sandbox",
    async (_id, evalCase) => {
      const trial = await runScriptedStudioCodeCase(evalCase);
      const hardFailures = trial.checks.filter(
        (check) => check.severity === "hard" && !check.passed,
      );
      expect(hardFailures).toEqual([]);
      expect(trial.status).toBe(evalCase.expect.status);
    },
  );

  it("needs one fix round for the brief whose first output does not compile", async () => {
    const evalCase = cases.find((candidate) => candidate.id === "first-output-fails");
    if (evalCase === undefined) throw new Error("case missing");
    const trial = await runScriptedStudioCodeCase(evalCase);
    const fixes = trial.events.filter(
      (event) => event.type === "studio.code.unit.settled" && event.payload.step === "fix",
    );
    expect(fixes).toHaveLength(1);
    expect(trial.checks.find((check) => check.kind === "fix_rounds_within_limit")?.detail).toBe(
      "1 fix rounds",
    );
  });
});
