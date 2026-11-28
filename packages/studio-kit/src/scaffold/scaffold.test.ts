import {
  ARCHETYPES,
  BASE_SPEC_NAME,
  BASE_THEME_ID,
  blockCount,
  ProductBriefSchema,
  SpecOpSchema,
  STUDIO_LIMITS,
  validateSlots,
  validateSpec,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { KIT_CATALOGUE } from "../catalogue";
import { compileProject } from "../compile";
import { createKitScaffolder } from "../index";
import {
  datasetFor,
  EXAMPLE_BRIEFS,
  PROJECT_ID,
  SALES_TABLE,
  scaffoldSpec,
  tablesFor,
} from "../testing/fixtures";

const scaffolder = createKitScaffolder();

describe("scaffold", () => {
  for (const archetype of ARCHETYPES)
    it(`builds a complete, valid, compiling ${archetype} from the visitor's words`, () => {
      const result = scaffolder.scaffold({
        projectId: PROJECT_ID,
        brief: EXAMPLE_BRIEFS[archetype],
        archetype,
      });
      expect(ProductBriefSchema.safeParse(result.brief).success).toBe(true);
      expect(result.brief.source).toBe("default");
      for (const op of result.ops)
        expect(SpecOpSchema.safeParse(op).success, JSON.stringify(op).slice(0, 200)).toBe(true);
      const spec = scaffoldSpec(archetype);
      expect(validateSpec(spec, KIT_CATALOGUE)).toEqual([]);
      expect(spec.name).not.toBe(BASE_SPEC_NAME);
      expect(spec.theme.themeId).not.toBe(BASE_THEME_ID);
      expect(spec.archetype).toBe(archetype);
      expect(blockCount(spec)).toBeGreaterThanOrEqual(3);
      expect(blockCount(spec)).toBeLessThanOrEqual(STUDIO_LIMITS.createBlocks);
      expect(spec.requirements.length).toBeGreaterThan(0);
      for (const requirement of spec.requirements) expect(requirement.status).toBe("met");
      const compiled = compileProject(spec, "preview");
      expect(compiled.ok, compiled.ok ? "" : JSON.stringify(compiled.issues)).toBe(true);
      if (compiled.ok)
        expect({ archetype, outputHash: compiled.manifest.outputHash }).toMatchSnapshot();
    });

  it("uses the visitor's own words for the name and the requirements", () => {
    const spec = scaffoldSpec("landing");
    expect(spec.name).toBe("Dog-walking in Leeds");
    const booking = spec.requirements.find((requirement) => requirement.kind === "booking");
    expect(booking?.text).toBe("booking requests");
    expect(booking?.pageId).toBe("home");
    expect(spec.pages[0]?.blocks.some((block) => block.type === "booking-form")).toBe(true);
    expect(scaffoldSpec("business").name).toBe("Crumb & Co");
    expect(scaffoldSpec("portfolio").name).toBe("Sam Rivera");
    expect(scaffoldSpec("docs").name).toBe("Weather service API docs");
    expect(scaffoldSpec("tracker").name).toBe("Habit tracker");
  });

  it("detects the archetype by keyword rules", () => {
    for (const archetype of ARCHETYPES)
      expect(scaffolder.detectArchetype(EXAMPLE_BRIEFS[archetype]), archetype).toBe(archetype);
    expect(scaffolder.detectArchetype("something nice")).toBe("landing");
  });

  it("names unsupported features with their closest alternative", () => {
    const result = scaffolder.scaffold({
      projectId: PROJECT_ID,
      brief: "An online shop with checkout, user accounts and a mobile app",
    });
    const features = result.brief.unsupported.map((entry) => entry.feature);
    expect(features).toEqual(expect.arrayContaining(["payments", "accounts", "native-app"]));
    expect(result.brief.fit).toBe("partial");
    expect(result.brief.unsupported.every((entry) => entry.alternative.length > 10)).toBe(true);
    const clone = scaffolder.scaffold({ projectId: PROJECT_ID, brief: "A clone of Airbnb" });
    expect(clone.brief.fit).toBe("unsupported");
  });

  it("binds a dashboard's charts and tables to the datasets it is given", () => {
    const dataset = datasetFor(SALES_TABLE);
    const spec = scaffoldSpec("dashboard", { datasets: [dataset] });
    expect(spec.datasets).toEqual([dataset]);
    const charts = spec.pages
      .flatMap((page) => page.blocks)
      .filter((block) => block.type === "chart");
    expect(charts.length).toBe(2);
    expect(charts.map((block) => [block.slots.x, block.slots.y])).toEqual([
      ["region", "revenue"],
      ["month", "revenue"],
    ]);
    expect(validateSpec(spec, KIT_CATALOGUE)).toEqual([]);
    const compiled = compileProject(spec, "preview", {
      datasets: tablesFor([[dataset, SALES_TABLE]]),
    });
    expect(compiled.ok).toBe(true);
  });

  it("returns a valid default block for every catalogue type", () => {
    const dataset = datasetFor(SALES_TABLE);
    const habits = scaffoldSpec("tracker");
    const tasks = scaffoldSpec("tracker", { brief: "A task tracker with a calendar" });
    const spec = {
      ...habits,
      collections: [...habits.collections, ...tasks.collections],
      datasets: [dataset],
      aiFeatures: [
        {
          id: "summary",
          kind: "summarise" as const,
          label: "Summarise",
          inputMaxChars: 500,
          length: "short" as const,
        },
      ],
    };
    const brief = scaffolder.scaffold({ projectId: PROJECT_ID, brief: "A habit tracker" }).brief;
    for (const definition of KIT_CATALOGUE.blocks) {
      const block = scaffolder.defaultBlock({
        spec,
        brief,
        type: definition.type,
        blockId: "fresh",
      });
      expect(block, definition.type).not.toBeNull();
      if (block === null) continue;
      expect(
        validateSlots(definition, block.slots, { spec, catalogue: KIT_CATALOGUE }),
        definition.type,
      ).toEqual([]);
      expect(block.source).toBe("default");
    }
    expect(
      scaffolder.defaultBlock({ spec, brief, type: "no-such-block", blockId: "x" }),
    ).toBeNull();
  });
});
