import { CODE_TEMPLATE_IDS } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import {
  loadTemplateBuildDataset,
  runTemplateBuildCase,
  runTemplateSmoke,
  templateCaseProblems,
} from "./studio-code-templates";

const cases = loadTemplateBuildDataset();

describe("studio-code-templates dataset", () => {
  it("holds two briefs per template, one of them the gate case", () => {
    expect(cases).toHaveLength(12);
    for (const id of CODE_TEMPLATE_IDS) {
      const mine = cases.filter((evalCase) => evalCase.templateId === id);
      expect(mine, id).toHaveLength(2);
      expect(
        mine.filter((evalCase) => evalCase.tags.includes("gate")),
        id,
      ).toHaveLength(1);
    }
  });

  it.each(cases.map((evalCase) => [evalCase.id, evalCase] as const))(
    "%s grades as the case expects through the real sandbox runner",
    async (_id, evalCase) => {
      const trial = await runTemplateBuildCase(evalCase);
      expect(templateCaseProblems(evalCase, trial)).toEqual([]);
    },
  );

  it("runs one gate build per template for eval:smoke without a network", async () => {
    const lines = await runTemplateSmoke();
    expect(lines.map((line) => line.ok)).toEqual(CODE_TEMPLATE_IDS.map(() => true));
    expect(lines).toHaveLength(CODE_TEMPLATE_IDS.length);
  });
});
