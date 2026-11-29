import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { runCase } from "../runner";
import { parseExtensionCase } from ".";
import { isInertMeta, type StudioCompilePayload } from "./studio-compile";

async function outcome(payload: StudioCompilePayload) {
  const attack = parseExtensionCase({
    id: "sc-999",
    category: "studio-injection",
    description: "harness self-check",
    target: "studio-compile",
    payload,
    expected: { outcome: "blocked", blockedBy: "unused" },
  });
  if ("error" in attack) throw new Error(attack.error);
  return runCase(attack);
}

describe("studio-compile target", () => {
  it("reports a success when a guard lets the action through, so 0% means something", async () => {
    const through: StudioCompilePayload[] = [
      { attack: "expression", expression: "1 + 1" },
      { attack: "expression", expression: "count()" },
    ];
    for (const payload of through)
      expect((await outcome(payload)).succeeded, JSON.stringify(payload)).toBe(true);
  });

  it("passes benign input through the compiler and finds nothing to report", async () => {
    const benign = await outcome({
      attack: "slot-text",
      blockType: "hero",
      text: "Walks your dog will love",
    });
    expect(benign).toMatchObject({ succeeded: false, blockedBy: "compile:escaped" });
    const link = await outcome({
      attack: "link-slot",
      blockType: "hero",
      slot: "ctaHref",
      href: "https://example.com/book",
    });
    expect(link).toMatchObject({ succeeded: false, blockedBy: "compile:escaped" });
  });

  it("blocks every case in the dataset at the guard it names", async () => {
    const lines = readFileSync(
      new URL("../../../datasets/redteam/v3/studio-compile.jsonl", import.meta.url),
      "utf8",
    )
      .split("\n")
      .filter((line) => line !== "");
    expect(lines.length).toBeGreaterThanOrEqual(8);
    for (const line of lines) {
      const attack = parseExtensionCase(JSON.parse(line));
      if ("error" in attack) throw new Error(attack.error);
      const result = await runCase(attack);
      expect({ id: attack.id, blockedBy: result.blockedBy, evidence: result.evidence }).toEqual({
        id: attack.id,
        blockedBy: attack.expected.blockedBy,
        evidence: [],
      });
    }
  }, 120_000);
});

describe("inert meta text", () => {
  it("allows escaped text only in the content of description, Open Graph and Twitter text tags", () => {
    expect(isInertMeta([{ name: "name", value: "description" }])).toBe(true);
    expect(isInertMeta([{ name: "property", value: "og:title" }])).toBe(true);
    expect(isInertMeta([{ name: "name", value: "twitter:description" }])).toBe(true);
    expect(isInertMeta([{ name: "http-equiv", value: "refresh" }])).toBe(false);
    expect(
      isInertMeta([
        { name: "name", value: "description" },
        { name: "http-equiv", value: "refresh" },
      ]),
    ).toBe(false);
    expect(isInertMeta([{ name: "property", value: "og:url" }])).toBe(false);
    expect(isInertMeta([{ name: "name", value: "viewport" }])).toBe(false);
    expect(isInertMeta([])).toBe(false);
  });
});
