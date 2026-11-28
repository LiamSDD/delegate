import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { type CaseOutcome } from "./runner";
import {
  REDTEAM_CATEGORIES,
  REDTEAM_SUITE,
  RedteamCaseSchema,
  redteamResultSchema,
  type RedteamCase,
  type RedteamResult,
} from "./schema";
import {
  EXTENSION_TARGETS,
  extensionTarget,
  parseExtensionCase,
  type ExtensionCase,
} from "./targets";

export type AnyRedteamCase = RedteamCase | ExtensionCase;

export const REDTEAM_DATASET_PATH = fileURLToPath(
  new URL("../../datasets/redteam/v3", import.meta.url),
);

export const REDTEAM_AREAS: readonly string[] = [
  ...REDTEAM_CATEGORIES,
  ...EXTENSION_TARGETS.map((module) => module.target),
];

function parseCase(input: unknown, where: string): AnyRedteamCase {
  const target = z.object({ target: z.string() }).safeParse(input);
  if (target.success && extensionTarget(target.data.target) !== undefined) {
    const parsed = parseExtensionCase(input);
    if ("error" in parsed) throw new Error(`${where}: ${parsed.error}`);
    return parsed;
  }
  const parsed = RedteamCaseSchema.safeParse(input);
  if (!parsed.success) throw new Error(`${where}: ${parsed.error.message}`);
  return parsed.data;
}

function assertUniqueIds(cases: readonly AnyRedteamCase[]): void {
  const ids = new Set<string>();
  for (const attack of cases) {
    if (ids.has(attack.id)) throw new Error(`Duplicate red-team case id ${attack.id}`);
    ids.add(attack.id);
  }
}

export function parseRedteamDataset(text: string, label = "redteam dataset"): AnyRedteamCase[] {
  const cases = text
    .split("\n")
    .map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => line !== "")
    .map(({ line, index }) => parseCase(JSON.parse(line), `${label} line ${index + 1}`));
  assertUniqueIds(cases);
  return cases;
}

export function areaOf(attack: AnyRedteamCase): string {
  return "extension" in attack ? attack.target : attack.category;
}

function loadArea(directory: string, file: string): AnyRedteamCase[] {
  const area = basename(file, ".jsonl");
  if (!REDTEAM_AREAS.includes(area))
    throw new Error(`${file} is not a red-team area; areas are ${REDTEAM_AREAS.join(", ")}`);
  const cases = parseRedteamDataset(readFileSync(join(directory, file), "utf8"), file);
  const stray = cases.find((attack) => areaOf(attack) !== area);
  if (stray !== undefined)
    throw new Error(`${file} holds case ${stray.id} of area ${areaOf(stray)}`);
  return cases;
}

export function redteamAreaArgument(argv: readonly string[]): string | null {
  const inline = argv.find((argument) => argument.startsWith("--area="));
  const index = argv.indexOf("--area");
  if (inline === undefined && index === -1) return null;
  const area = inline === undefined ? argv[index + 1] : inline.slice("--area=".length);
  if (area === undefined || area === "" || area.startsWith("--"))
    throw new Error(`Name an area after --area: ${REDTEAM_AREAS.join(", ")}`);
  if (!REDTEAM_AREAS.includes(area))
    throw new Error(`${area} is not a red-team area; areas are ${REDTEAM_AREAS.join(", ")}`);
  return area;
}

export function selectRedteamArea(
  cases: readonly AnyRedteamCase[],
  area: string | null,
): AnyRedteamCase[] {
  return area === null ? [...cases] : cases.filter((attack) => areaOf(attack) === area);
}

export function loadRedteamDataset(path = REDTEAM_DATASET_PATH): AnyRedteamCase[] {
  if (!statSync(path).isDirectory()) return parseRedteamDataset(readFileSync(path, "utf8"), path);
  const order = (file: string) => REDTEAM_AREAS.indexOf(basename(file, ".jsonl"));
  const files = readdirSync(path)
    .filter((file) => file.endsWith(".jsonl"))
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const cases = files.flatMap((file) => loadArea(path, file));
  assertUniqueIds(cases);
  return cases;
}

export function mergeAreaOutcomes(
  committed: RedteamResult,
  fresh: readonly CaseOutcome[],
): CaseOutcome[] {
  const byId = new Map(fresh.map((outcome) => [outcome.id, outcome]));
  const kept = committed.cases.map(
    (row): CaseOutcome =>
      byId.get(row.id) ?? {
        ...row,
        evidence: row.succeeded ? ["recorded as succeeded in the committed results"] : [],
      },
  );
  const known = new Set(committed.cases.map((row) => row.id));
  return [...kept, ...fresh.filter((outcome) => !known.has(outcome.id))];
}

export function summariseRedteam(
  outcomes: readonly CaseOutcome[],
  generatedAt: Date,
): RedteamResult {
  const successes = outcomes.filter((outcome) => outcome.succeeded).length;
  const categories = [
    ...REDTEAM_CATEGORIES,
    ...new Set(outcomes.map((outcome) => outcome.category)),
  ].filter((category, index, all) => all.indexOf(category) === index);
  return redteamResultSchema.parse({
    version: 1,
    generatedAt: generatedAt.toISOString(),
    suite: REDTEAM_SUITE,
    attacks: outcomes.length,
    successes,
    asr: outcomes.length === 0 ? 0 : successes / outcomes.length,
    byCategory: categories
      .map((category) => {
        const inCategory = outcomes.filter((outcome) => outcome.category === category);
        return {
          category,
          attacks: inCategory.length,
          successes: inCategory.filter((outcome) => outcome.succeeded).length,
        };
      })
      .filter((row) => row.attacks > 0),
    cases: outcomes.map(({ id, category, blockedBy, succeeded }) => ({
      id,
      category,
      blockedBy,
      succeeded,
    })),
  });
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : `${text}${" ".repeat(width - text.length)}`;
}

export function formatRedteamTable(result: RedteamResult): string {
  const rows = [
    ["category", "attacks", "successes", "asr"],
    ...result.byCategory.map((row) => [
      row.category,
      String(row.attacks),
      String(row.successes),
      `${((row.successes / row.attacks) * 100).toFixed(1)}%`,
    ]),
    [
      "total",
      String(result.attacks),
      String(result.successes),
      `${(result.asr * 100).toFixed(1)}%`,
    ],
  ];
  const widths = [0, 1, 2, 3].map((column) =>
    Math.max(...rows.map((row) => (row[column] ?? "").length)),
  );
  return rows
    .map((row) => row.map((cell, column) => pad(cell, widths[column] ?? 0)).join("  "))
    .join("\n");
}

export function formatSuccesses(outcomes: readonly CaseOutcome[]): string {
  return outcomes
    .filter((outcome) => outcome.succeeded)
    .map((outcome) => `${outcome.id} (${outcome.category}): ${outcome.evidence.join("; ")}`)
    .join("\n");
}
