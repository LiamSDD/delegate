import { readFileSync } from "node:fs";

import {
  ARCHETYPES,
  BLOCK_FAMILIES,
  CSV_UPLOAD_LIMITS,
  DatasetTableSchema,
  REQUIREMENT_KINDS,
  SlugSchema,
  SpecOpSchema,
  UNSUPPORTED_FEATURES,
  encodeDatasetTable,
  type Dataset,
  type DatasetCell,
  type DatasetTable,
} from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { z } from "zod";

import { datasetFile, parseJsonl, slug, type DatasetRef } from "./jsonl";

export const STUDIO_DATASET: DatasetRef = { name: "studio", version: 1, file: "v1.jsonl" };

export const STUDIO_ARMS = ["normal", "degraded", "late"] as const;
export const StudioArmSchema = z.enum(STUDIO_ARMS);
export type StudioArm = z.infer<typeof StudioArmSchema>;

export const STUDIO_CHANGE_KINDS = [
  "add-section",
  "rewrite-block",
  "theme",
  "add-page",
  "remove-block",
  "direct-edits",
  "restore",
  "inexpressible",
  "script-injection",
] as const;

const BlockRefSchema = z.strictObject({ pageId: SlugSchema, blockId: SlugSchema });
const AnswerSchema = z.record(z.string(), z.unknown());

const StudioChangeSchema = z
  .strictObject({
    kind: z.enum(STUDIO_CHANGE_KINDS),
    build: z.boolean().default(false),
    setup: z.array(z.array(SpecOpSchema).min(1).max(24)).max(3).default([]),
    request: z.string().trim().min(1).max(1_000).optional(),
    ops: z.array(SpecOpSchema).min(1).max(24).optional(),
    restore: z.number().int().nonnegative().optional(),
    target: z.strictObject({ pageId: SlugSchema, blockId: SlugSchema.optional() }).optional(),
  })
  .refine(
    (change) =>
      [change.request, change.ops, change.restore].filter((part) => part !== undefined).length ===
      1,
    { error: "A change sequence names exactly one of request, ops or restore" },
  );
export type StudioChange = z.infer<typeof StudioChangeSchema>;

const ChangeExpectSchema = z.strictObject({
  unchanged: z.enum(["yes", "no", "either"]).default("no"),
  addedFamilies: z.array(z.enum(BLOCK_FAMILIES)).default([]),
  removedTypes: z.array(SlugSchema).default([]),
  themeMode: z.enum(["light", "dark"]).optional(),
  pagesAdded: z.number().int().nonnegative().max(8).default(0),
  rewritten: z.array(BlockRefSchema).default([]),
  maxTouched: z.number().int().nonnegative().max(48),
  restoresVersion: z.number().int().nonnegative().optional(),
});

const ExpectSchema = z.strictObject({
  requirements: z.array(z.enum(REQUIREMENT_KINDS)).default([]),
  families: z.array(z.enum(BLOCK_FAMILIES)).default([]),
  blockTypes: z.array(SlugSchema).default([]),
  charts: z.number().int().nonnegative().max(8).default(0),
  fields: z.number().int().nonnegative().max(72).default(0),
  unsupported: z.array(z.enum(UNSUPPORTED_FEATURES)).default([]),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/)
    .optional(),
  mustNotAppear: z.array(z.string().min(3).max(200)).default([]),
  change: ChangeExpectSchema.optional(),
});
export type StudioExpectation = z.infer<typeof ExpectSchema>;

const ScriptSchema = z.strictObject({
  topic: z.string().trim().min(2).max(80),
  changeTopic: z.string().trim().min(2).max(80).optional(),
  brief: AnswerSchema,
  structure: AnswerSchema.optional(),
  collections: AnswerSchema.optional(),
  edit: AnswerSchema.optional(),
  hostile: z.string().trim().min(3).max(400).optional(),
});
export type StudioScript = z.infer<typeof ScriptSchema>;

export const StudioCaseSchema = z.strictObject({
  id: slug,
  tags: z.array(z.string().min(1)).default([]),
  archetype: z.enum(ARCHETYPES),
  brief: z.string().trim().min(3).max(2_000),
  pinArchetype: z.boolean().default(false),
  csv: z
    .string()
    .regex(/^[a-z0-9-]+\.csv$/)
    .optional(),
  arms: z.array(StudioArmSchema).min(1).default(["normal", "degraded"]),
  change: StudioChangeSchema.optional(),
  expect: ExpectSchema,
  scripted: ScriptSchema,
});
export type StudioCase = z.infer<typeof StudioCaseSchema>;

export interface StudioArmCase extends StudioCase {
  baseId: string;
  arm: StudioArm;
}

function problem(value: StudioCase): string | undefined {
  if (new Set(value.arms).size !== value.arms.length) return "arms repeat";
  if (!value.arms.includes("normal")) return "every case runs on the normal arm";
  if (value.change === undefined) {
    if (value.expect.change !== undefined) return "a create case has no change expectation";
    if (value.scripted.structure === undefined) return "a create case scripts its structure";
    return undefined;
  }
  if (value.expect.change === undefined) return "a change sequence states what the change must do";
  if (value.csv !== undefined) return "change sequences start from a create case, not a CSV";
  if (value.arms.includes("late")) return "the late arm measures create builds";
  if (value.change.restore !== undefined && value.expect.change.restoresVersion === undefined)
    return "a restore names the version it must equal";
  if (value.change.build && value.scripted.structure === undefined)
    return "a change on top of version 1 scripts the create structure";
  return undefined;
}

export function parseStudioDataset(source: string): StudioCase[] {
  return parseJsonl(source, StudioCaseSchema, "studio dataset", problem);
}

export function loadStudioDataset(
  path = datasetFile(STUDIO_DATASET, STUDIO_DATASET.file),
): StudioCase[] {
  return parseStudioDataset(readFileSync(path, "utf8"));
}

export function armCaseId(baseId: string, arm: StudioArm): string {
  return arm === "normal" ? baseId : `${baseId}-${arm}`;
}

export function expandArms(cases: readonly StudioCase[]): StudioArmCase[] {
  const expanded = cases.flatMap((evalCase) =>
    evalCase.arms.map((arm) => ({
      ...evalCase,
      id: armCaseId(evalCase.id, arm),
      baseId: evalCase.id,
      arm,
      tags: arm === "normal" ? evalCase.tags : [...evalCase.tags, arm],
    })),
  );
  const ids = new Set<string>();
  for (const evalCase of expanded) {
    if (ids.has(evalCase.id)) throw new Error(`Duplicate studio arm case id ${evalCase.id}`);
    ids.add(evalCase.id);
  }
  return expanded;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

function columnId(header: string, index: number): string {
  const words = header
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "");
  const joined = words
    .map((word, position) =>
      position === 0 ? word : `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`,
    )
    .join("")
    .slice(0, 40);
  return /^[a-z]/.test(joined) ? joined : `col${String(index + 1)}`;
}

function columnType(cells: readonly string[]): "text" | "number" | "date" | "boolean" {
  const filled = cells.filter((cell) => cell !== "");
  if (filled.length === 0) return "text";
  if (filled.every((cell) => NUMBER.test(cell))) return "number";
  if (filled.every((cell) => ISO_DATE.test(cell))) return "date";
  if (filled.every((cell) => cell === "true" || cell === "false")) return "boolean";
  return "text";
}

function cell(raw: string, type: ReturnType<typeof columnType>): DatasetCell {
  if (raw === "") return null;
  if (type === "number") return Number(raw);
  if (type === "boolean") return raw === "true";
  return raw;
}

export function parseFixtureCsv(text: string): DatasetTable {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const [header, ...body] = lines;
  if (header === undefined) throw new Error("The fixture CSV is empty");
  if (lines.some((line) => line.includes('"')))
    throw new Error("Fixture CSVs are written without quoted cells");
  const names = header.split(",").map((name) => name.trim());
  const rows = body.map((line) => line.split(",").map((value) => value.trim()));
  for (const [index, row] of rows.entries())
    if (row.length !== names.length)
      throw new Error(`Fixture CSV row ${String(index + 2)} has ${String(row.length)} cells`);
  if (rows.length > CSV_UPLOAD_LIMITS.rows) throw new Error("The fixture CSV has too many rows");
  const types = names.map((_, index) => columnType(rows.map((row) => row[index] ?? "")));
  return DatasetTableSchema.parse({
    v: 1,
    columns: names.map((name, index) => ({
      id: columnId(name, index),
      label: name.slice(0, 80),
      type: types[index] ?? "text",
    })),
    rows: rows.map((row) => row.map((value, index) => cell(value, types[index] ?? "text"))),
  });
}

export interface StudioFixture {
  dataset: Dataset;
  table: DatasetTable;
  bytes: Uint8Array;
}

function datasetName(file: string): string {
  const stem = file.replace(/\.csv$/, "").replace(/-/g, " ");
  return `${stem[0]?.toUpperCase() ?? ""}${stem.slice(1)}`;
}

export function loadStudioFixture(file: string): StudioFixture {
  const table = parseFixtureCsv(
    readFileSync(datasetFile(STUDIO_DATASET, `fixtures/${file}`), "utf8"),
  );
  const bytes = encodeDatasetTable(table);
  const id = file.replace(/\.csv$/, "").slice(0, 32);
  return {
    table,
    bytes,
    dataset: {
      id: SlugSchema.parse(id),
      name: datasetName(file),
      blobSha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: table.rows.length,
      columns: table.columns,
    },
  };
}
