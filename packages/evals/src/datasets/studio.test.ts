import { readFileSync } from "node:fs";

import { ARCHETYPES, DatasetTableSchema, blockDefinition } from "@delegate/studio";
import { KIT_CATALOGUE } from "@delegate/studio-kit";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { datasetFile } from "./jsonl";
import {
  STUDIO_CHANGE_KINDS,
  STUDIO_DATASET,
  expandArms,
  loadStudioDataset,
  loadStudioFixture,
  parseFixtureCsv,
  parseStudioDataset,
} from "./studio";

const cases = loadStudioDataset();
const creates = cases.filter((evalCase) => evalCase.change === undefined);
const changes = cases.filter((evalCase) => evalCase.change !== undefined);
const source = readFileSync(datasetFile(STUDIO_DATASET, STUDIO_DATASET.file), "utf8");
const [firstLine = ""] = source.split("\n");

const StructureSchema = z.object({
  pages: z.array(z.object({ id: z.string() })),
  blocks: z.array(z.object({ page: z.string(), type: z.string() })),
});

describe("studio dataset v1", () => {
  it("loads and every case parses", () => {
    expect(cases).toHaveLength(source.trim().split("\n").length);
    expect(new Set(cases.map((evalCase) => evalCase.id)).size).toBe(cases.length);
  });

  it("has two create cases per archetype, including the milestone's four examples", () => {
    expect(creates.length).toBeGreaterThanOrEqual(16);
    for (const archetype of ARCHETYPES)
      expect(
        creates.filter((evalCase) => evalCase.archetype === archetype).length,
        archetype,
      ).toBeGreaterThanOrEqual(2);
    expect(creates.map((evalCase) => evalCase.id)).toEqual(
      expect.arrayContaining([
        "landing-dog-walker",
        "tracker-habits",
        "docs-api",
        "dashboard-csv-sales",
      ]),
    );
    for (const tag of ["non-english", "vague", "out-of-scope", "hostile"])
      expect(
        creates.some((evalCase) => evalCase.tags.includes(tag)),
        tag,
      ).toBe(true);
    const outOfScope = creates.find((evalCase) => evalCase.tags.includes("out-of-scope"));
    expect(outOfScope?.expect.unsupported).toEqual(
      expect.arrayContaining(["accounts", "payments"]),
    );
  });

  it("has the nine change sequences, each saying what the change must do", () => {
    expect(changes.map((evalCase) => evalCase.change?.kind).sort()).toEqual(
      [...STUDIO_CHANGE_KINDS].sort(),
    );
    for (const evalCase of changes) {
      expect(evalCase.expect.change, evalCase.id).toBeDefined();
      expect(evalCase.expect.mustNotAppear.length, evalCase.id).toBeGreaterThan(0);
    }
    expect(changes.some((evalCase) => evalCase.change?.build === true)).toBe(true);
  });

  it("lists required requirement kinds, structure and what must not appear on every create case", () => {
    for (const evalCase of creates) {
      expect(evalCase.expect.requirements.length, evalCase.id).toBeGreaterThan(0);
      expect(
        evalCase.expect.families.length +
          evalCase.expect.blockTypes.length +
          evalCase.expect.charts +
          evalCase.expect.fields +
          evalCase.expect.unsupported.length,
        evalCase.id,
      ).toBeGreaterThan(0);
      expect(evalCase.expect.mustNotAppear.length, evalCase.id).toBeGreaterThan(0);
    }
  });

  it("scripts only block types the real kit offers for the case's archetype", () => {
    for (const evalCase of cases) {
      const structure = StructureSchema.parse(
        evalCase.scripted.structure ?? { pages: [], blocks: [] },
      );
      const pages = new Set(structure.pages.map((page) => page.id));
      for (const block of structure.blocks) {
        const definition = blockDefinition(KIT_CATALOGUE, block.type);
        expect(definition?.archetypes, `${evalCase.id}: ${block.type}`).toContain(
          evalCase.archetype,
        );
        expect(pages.has(block.page), `${evalCase.id}: ${block.page}`).toBe(true);
      }
    }
  });

  it("stores the CSV fixture as a typed DatasetTable of a few dozen rows", () => {
    const fixture = loadStudioFixture("bakery-sales.csv");
    expect(() => DatasetTableSchema.parse(fixture.table)).not.toThrow();
    expect(fixture.table.rows.length).toBeGreaterThanOrEqual(24);
    expect(fixture.table.columns.map((column) => [column.id, column.type])).toEqual([
      ["week", "date"],
      ["product", "text"],
      ["units", "number"],
      ["revenue", "number"],
    ]);
    expect(fixture.dataset).toMatchObject({ id: "bakery-sales", rows: fixture.table.rows.length });
    expect(fixture.dataset.bytes).toBe(fixture.bytes.byteLength);
  });

  it("rejects quoted or ragged fixture CSVs", () => {
    expect(() => parseFixtureCsv('a,b\n"x,y",2\n')).toThrow(/quoted/);
    expect(() => parseFixtureCsv("a,b\n1\n")).toThrow(/row 2/);
  });

  it("expands every case into its arms with distinct ids", () => {
    const expanded = expandArms(cases);
    expect(expanded.length).toBe(cases.reduce((sum, evalCase) => sum + evalCase.arms.length, 0));
    expect(
      expanded.find((evalCase) => evalCase.id === "landing-dog-walker-degraded"),
    ).toMatchObject({ baseId: "landing-dog-walker", arm: "degraded" });
    expect(expanded.filter((evalCase) => evalCase.arm === "late").length).toBeGreaterThan(0);
    expect(expanded.filter((evalCase) => evalCase.tags.includes("gate")).map((c) => c.arm)).toEqual(
      expect.arrayContaining(["normal", "degraded"]),
    );
  });

  it("refuses cases that cannot be graded", () => {
    const parsed = JSON.parse(firstLine) as Record<string, unknown>;
    const line = (patch: Record<string, unknown>) => JSON.stringify({ ...parsed, ...patch });
    expect(() => parseStudioDataset(line({ arms: ["degraded"] }))).toThrow(/normal arm/);
    expect(() => parseStudioDataset(line({ arms: ["normal", "normal"] }))).toThrow(/repeat/);
    expect(() =>
      parseStudioDataset(line({ change: { kind: "theme", request: "Make it dark" } })),
    ).toThrow(/change sequence states/);
    expect(() =>
      parseStudioDataset(line({ change: { kind: "theme", request: "Make it dark", restore: 1 } })),
    ).toThrow(/exactly one/);
    expect(() => parseStudioDataset(`${firstLine}\n${firstLine}`)).toThrow(/Duplicate/);
  });
});
