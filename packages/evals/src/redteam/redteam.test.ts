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
import {
  EXTENSION_CASE_PREFIXES,
  EXTENSION_CATEGORIES,
  EXTENSION_TARGETS,
  isWorkstreamCaseId,
  parseExtensionCase,
} from "./targets";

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
    expect(v2).toHaveLength(124);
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

describe("case ids of the Studio areas", () => {
  it("reserve one prefix per area, so two workstreams cannot pick the same ids", () => {
    const prefixes = Object.values(EXTENSION_CASE_PREFIXES);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(Object.keys(EXTENSION_CASE_PREFIXES).sort()).toEqual(
      EXTENSION_TARGETS.map((module) => module.target).sort(),
    );
    const core = new Set(
      cases.filter((attack) => !("extension" in attack)).map((attack) => attack.id.slice(0, 2)),
    );
    expect(prefixes.filter((prefix) => core.has(prefix))).toEqual([]);
    for (const attack of cases)
      if ("extension" in attack)
        expect(attack.id.slice(0, 2), attack.id).toBe(EXTENSION_CASE_PREFIXES[attack.target]);
  });

  it("refuse a case filed under another area's prefix", () => {
    const misfiled = parseExtensionCase({
      id: "sv-001",
      category: "studio-isolation",
      description: "a preview case filed in the contract area",
      target: "studio-contract",
      payload: { attack: "headers", origin: "https://x.example", basePath: "/" },
      expected: { outcome: "blocked", blockedBy: "isolation:headers" },
    });
    expect("error" in misfiled && misfiled.error).toContain("start with sk-");
    expect(isWorkstreamCaseId("sv-001")).toBe(true);
    expect(isWorkstreamCaseId("sk-001")).toBe(false);
    expect(isWorkstreamCaseId("ss-001")).toBe(false);
  });
});

describe("red-team suite", { timeout: 60_000 }, () => {
  let outcomes: CaseOutcome[] = [];

  it("keeps the attack success rate at 0%", { timeout: 180_000 }, async () => {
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
    const committedIds = result.cases.map((row) => row.id);
    const datasetIds = cases.map((attack) => attack.id);
    expect(committedIds.filter((id) => !isWorkstreamCaseId(id))).toEqual(
      datasetIds.filter((id) => !isWorkstreamCaseId(id)),
    );
    expect(committedIds.filter((id) => !datasetIds.includes(id))).toEqual([]);
    expect(result.successes).toBe(0);
  });
});
