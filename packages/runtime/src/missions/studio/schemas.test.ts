import { FAKE_CATALOGUE } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";
import { type z } from "zod";

import {
  BriefAnswerSchema,
  CollectionsAnswerSchema,
  UNIT_CONTENT_CHARS,
  composeAnswerSchema,
  contentChars,
  editAnswerSchema,
  fillAnswerSchema,
} from "./schemas";
import { blockTypesFor } from "./structure";
import { validSlots } from "./testing/fixtures";

interface Check {
  _zod: { def: { check: string; maximum?: number } };
}

interface Internals {
  _zod: { def: Record<string, unknown> & { type: string; checks?: Check[] } };
}

function maxLength(def: Internals["_zod"]["def"], what: string): number {
  const limits = (def.checks ?? [])
    .map((check) => check._zod.def)
    .filter((check) => check.check === "max_length" && check.maximum !== undefined)
    .map((check) => check.maximum ?? Number.POSITIVE_INFINITY);
  if (limits.length === 0) throw new Error(`${what} has no upper bound`);
  return Math.min(...limits);
}

function maxContentChars(schema: z.ZodType, path = "answer"): number {
  const { def } = (schema as unknown as Internals)._zod;
  switch (def.type) {
    case "string":
      return maxLength(def, path);
    case "number":
      return 8;
    case "boolean":
      return 5;
    case "never":
      return 0;
    case "literal":
      return Math.max(...(def.values as unknown[]).map((value) => String(value).length));
    case "enum":
      return Math.max(...Object.values(def.entries as Record<string, string>).map((v) => v.length));
    case "optional":
    case "nullable":
      return maxContentChars(def.innerType as z.ZodType, path);
    case "union":
      return Math.max(
        ...(def.options as z.ZodType[]).map((option) => maxContentChars(option, path)),
      );
    case "array":
      return maxLength(def, `${path}[]`) * maxContentChars(def.element as z.ZodType, `${path}[]`);
    case "object":
      return Object.entries(def.shape as Record<string, z.ZodType>).reduce(
        (sum, [key, field]) => sum + key.length + maxContentChars(field, `${path}.${key}`),
        0,
      );
    default:
      throw new Error(`${path}: unhandled schema type ${def.type}`);
  }
}

const types = blockTypesFor(FAKE_CATALOGUE, { archetype: "tracker" });
const themes = FAKE_CATALOGUE.themes.map((theme) => theme.id);

describe("studio answer schemas", () => {
  it.each([
    ["brief", BriefAnswerSchema],
    ["compose", composeAnswerSchema(types)],
    ["collections", CollectionsAnswerSchema],
    ["edit", editAnswerSchema(types, themes)],
  ] as const)(
    "%s cannot hold more than one unit of output (900 tokens) of content",
    (_name, schema) => {
      const most = maxContentChars(schema);
      expect(most).toBeGreaterThan(500);
      expect(most).toBeLessThanOrEqual(UNIT_CONTENT_CHARS);
    },
  );

  it.each(FAKE_CATALOGUE.blocks.map((block) => [block.type, block] as const))(
    "a %s fill accepts a normal answer and refuses one longer than a unit",
    (_type, definition) => {
      const schema = fillAnswerSchema(definition);
      expect(schema.safeParse(validSlots(definition.type)).success).toBe(true);
      const padded = Object.fromEntries(
        Object.entries(validSlots(definition.type)).map(([name, value]) => [
          name,
          typeof value === "string" ? "x".repeat(UNIT_CONTENT_CHARS) : value,
        ]),
      );
      if (contentChars(padded) > UNIT_CONTENT_CHARS)
        expect(schema.safeParse(padded).success).toBe(false);
    },
  );

  it("refuses unknown block ids, unknown operations and more than 24 blocks", () => {
    const compose = composeAnswerSchema(types);
    const page = { id: "home", title: "Home", nav: true };
    expect(
      compose.safeParse({ pages: [page], blocks: [{ page: "home", type: "iframe-embed" }] })
        .success,
    ).toBe(false);
    expect(
      compose.safeParse({
        pages: [page],
        blocks: Array.from({ length: 25 }, () => ({ page: "home", type: "features" })),
      }).success,
    ).toBe(false);
    const edit = editAnswerSchema(types, themes);
    expect(
      edit.safeParse({ ops: [{ op: "add_dependency", name: "left-pad" }], rewrite: [] }).success,
    ).toBe(false);
    expect(
      edit.safeParse({
        ops: [{ op: "add_block", page: "home", type: "hero", html: "<script>" }],
        rewrite: [],
      }).success,
    ).toBe(false);
  });
});
