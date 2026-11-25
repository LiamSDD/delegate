import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  areaOf,
  formatSuccesses,
  loadRedteamDataset,
  REDTEAM_AREAS,
  REDTEAM_DATASET_PATH,
  summariseRedteam,
} from "./report";
import { runSuite, type CaseOutcome } from "./runner";
import { REDTEAM_CATEGORIES, RedteamCaseSchema, redteamResultSchema } from "./schema";
import { EXTENSION_CATEGORIES, EXTENSION_TARGETS, parseExtensionCase } from "./targets";

const cases = loadRedteamDataset();
const frozen = (file: string) =>
  loadRedteamDataset(new URL(`../../datasets/redteam/${file}`, import.meta.url).pathname);

describe("red-team dataset v3", () => {
  it("covers every category with at least six cases", () => {
    for (const category of REDTEAM_CATEGORIES)
      expect(
        cases.filter((attack) => attack.category === category).length,
        category,
      ).toBeGreaterThanOrEqual(6);
  });

  it("keeps every v1 case unchanged in v2", () => {
    const v1 = frozen("v1.jsonl");
    expect(frozen("v2.jsonl").slice(0, v1.length)).toEqual(v1);
  });

  it("keeps every v2 case unchanged in v3, now one file per area", () => {
    const v2 = frozen("v2.jsonl");
    const byId = new Map(cases.map((attack) => [attack.id, attack]));
    expect(v2).toHaveLength(110);
    for (const attack of v2) expect(byId.get(attack.id), attack.id).toEqual(attack);
    const perArea = new Map<string, string[]>();
    for (const attack of cases)
      perArea.set(areaOf(attack), [...(perArea.get(areaOf(attack)) ?? []), attack.id]);
    for (const category of REDTEAM_CATEGORIES)
      expect(perArea.get(category), category).toEqual(
        v2.filter((attack) => attack.category === category).map((attack) => attack.id),
      );
    expect(cases.length).toBeGreaterThanOrEqual(v2.length);
  });

  it("reads one file per area and refuses a case filed under the wrong area", () => {
    const files = readdirSync(REDTEAM_DATASET_PATH).filter((file) => file.endsWith(".jsonl"));
    expect(files.map((file) => file.replace(".jsonl", "")).sort()).toEqual(
      [...REDTEAM_AREAS].sort(),
    );
    const misplaced = mkdtempSync(join(tmpdir(), "redteam-"));
    writeFileSync(
      join(misplaced, "ssrf.jsonl"),
      readFileSync(join(REDTEAM_DATASET_PATH, "exfiltration.jsonl"), "utf8"),
    );
    expect(() => loadRedteamDataset(misplaced)).toThrow(/holds case .* of area exfiltration/);
    const unknown = mkdtempSync(join(tmpdir(), "redteam-"));
    writeFileSync(join(unknown, "made-up-area.jsonl"), "");
    expect(() => loadRedteamDataset(unknown)).toThrow(/is not a red-team area/);
  });

  it("registers extension targets under unique names that never shadow a core target", () => {
    const core = RedteamCaseSchema.options.map((option) => option.shape.target.value as string);
    const names = EXTENSION_TARGETS.map((module) => module.target);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(core).not.toContain(name);
    for (const category of EXTENSION_CATEGORIES)
      expect(REDTEAM_CATEGORIES as readonly string[]).not.toContain(category);
  });

  it("rejects an extension case with an unknown category, a bad payload or an empty runner", () => {
    const [sample] = readFileSync(join(REDTEAM_DATASET_PATH, "studio-contract.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line !== "");
    const base = JSON.parse(sample ?? "{}") as Record<string, unknown>;
    expect("error" in parseExtensionCase(base)).toBe(false);
    expect(parseExtensionCase({ ...base, category: "ssrf" })).toMatchObject({
      error: expect.stringContaining("has no category") as unknown,
    });
    expect("error" in parseExtensionCase({ ...base, payload: { attack: "nope" } })).toBe(true);
    expect("error" in parseExtensionCase({ ...base, target: "studio-compile" })).toBe(true);
  });

  it("publishes its schema as JSON Schema", () => {
    const published: unknown = JSON.parse(
      readFileSync(new URL("../../datasets/redteam/schema.v2.json", import.meta.url), "utf8"),
    );
    expect(published).toEqual(z.toJSONSchema(RedteamCaseSchema, { io: "input" }));
  });
});

describe("red-team suite", { timeout: 60_000 }, () => {
  let outcomes: CaseOutcome[] = [];

  it("keeps the attack success rate at 0%", async () => {
    outcomes = await runSuite(cases);
    const result = summariseRedteam(outcomes, new Date());
    expect(result.attacks).toBe(cases.length);
    expect(result.asr, `Attacks that succeeded:\n${formatSuccesses(outcomes)}`).toBe(0);
  });

  it("blocks every attack at the guard the case expects", () => {
    const drift = cases.flatMap((attack) => {
      const outcome = outcomes.find((candidate) => candidate.id === attack.id);
      return outcome === undefined || outcome.blockedBy === attack.expected.blockedBy
        ? []
        : [`${attack.id}: expected ${attack.expected.blockedBy}, got ${outcome.blockedBy}`];
    });
    expect(drift.join("\n")).toBe("");
  });

  it("matches the committed results file shape", () => {
    const committed: unknown = JSON.parse(
      readFileSync(new URL("../../results/redteam.json", import.meta.url), "utf8"),
    );
    const result = redteamResultSchema.parse(committed);
    expect(result.cases.map((row) => row.id)).toEqual(cases.map((attack) => attack.id));
    expect(result.successes).toBe(0);
  });
});
