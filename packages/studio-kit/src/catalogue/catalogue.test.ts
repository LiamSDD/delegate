import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  BLOCK_FAMILIES,
  KitCatalogueSchema,
  type BlockDefinition,
  type KitCatalogue,
  type ScalarSlotDefinition,
  type SlotDefinition,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { BLOCK_RENDERERS } from "../render/blocks";
import { KIT_MAJOR, KIT_VERSION } from "../version";
import { KIT_CATALOGUE } from "./index";

const SNAPSHOTS = fileURLToPath(new URL("./snapshots/", import.meta.url));

function narrowedScalar(before: ScalarSlotDefinition, after: ScalarSlotDefinition): string | null {
  if (after.kind !== before.kind) return "kind changed";
  if (after.required && !before.required) return "became required";
  if ((before.maxChars ?? Infinity) > (after.maxChars ?? Infinity)) return "maxChars narrowed";
  if (
    before.options !== undefined &&
    !before.options.every((option) => after.options?.includes(option) === true)
  )
    return "options removed";
  if (before.min !== undefined && (after.min ?? -Infinity) > before.min) return "min raised";
  if (before.max !== undefined && (after.max ?? Infinity) < before.max) return "max lowered";
  if (before.min === undefined && after.min !== undefined) return "min added";
  if (before.max === undefined && after.max !== undefined) return "max added";
  return null;
}

function narrowedSlot(before: SlotDefinition, after: SlotDefinition | undefined): string | null {
  if (after === undefined) return "removed";
  if (before.kind === "list" || after.kind === "list") {
    if (before.kind !== "list" || after.kind !== "list") return "kind changed";
    if (after.required && !before.required) return "became required";
    if (after.minItems > before.minItems || after.maxItems < before.maxItems)
      return "list size narrowed";
    for (const field of before.item) {
      const problem = narrowedSlot(
        field,
        after.item.find((candidate) => candidate.name === field.name),
      );
      if (problem !== null) return `${field.name} ${problem}`;
    }
    for (const field of after.item)
      if (field.required && !before.item.some((candidate) => candidate.name === field.name))
        return `${field.name} added as required`;
    return null;
  }
  return narrowedScalar(before, after);
}

export function supersetProblems(previous: KitCatalogue, current: KitCatalogue): string[] {
  const problems: string[] = [];
  for (const block of previous.blocks) {
    const now = current.blocks.find((candidate) => candidate.type === block.type);
    if (now === undefined) {
      problems.push(`block ${block.type} removed`);
      continue;
    }
    for (const variant of block.variants)
      if (!now.variants.includes(variant))
        problems.push(`${block.type} variant ${variant} removed`);
    for (const archetype of block.archetypes)
      if (!now.archetypes.includes(archetype))
        problems.push(`${block.type} no longer allowed for ${archetype}`);
    if ((now.maxPerPage ?? Infinity) < (block.maxPerPage ?? Infinity))
      problems.push(`${block.type} maxPerPage lowered`);
    for (const slot of block.slots) {
      const problem = narrowedSlot(
        slot,
        now.slots.find((candidate) => candidate.name === slot.name),
      );
      if (problem !== null) problems.push(`${block.type}.${slot.name} ${problem}`);
    }
    for (const slot of now.slots)
      if (slot.required && !block.slots.some((candidate) => candidate.name === slot.name))
        problems.push(`${block.type}.${slot.name} added as required`);
  }
  for (const theme of previous.themes) {
    const now = current.themes.find((candidate) => candidate.id === theme.id);
    if (now === undefined) problems.push(`theme ${theme.id} removed`);
    else
      for (const accent of theme.accents)
        if (!now.accents.includes(accent))
          problems.push(`theme ${theme.id} accent ${accent} removed`);
  }
  for (const font of previous.fonts)
    if (!current.fonts.includes(font)) problems.push(`font ${font} removed`);
  for (const icon of previous.icons)
    if (!current.icons.includes(icon)) problems.push(`icon ${icon} removed`);
  return problems;
}

describe("the kit catalogue", () => {
  it("parses with the contract schema and covers every family", () => {
    expect(KitCatalogueSchema.safeParse(KIT_CATALOGUE).success).toBe(true);
    expect(KIT_CATALOGUE.kitVersion).toBe(KIT_VERSION);
    expect(KIT_CATALOGUE.blocks.length).toBeGreaterThanOrEqual(38);
    for (const family of BLOCK_FAMILIES)
      expect(
        KIT_CATALOGUE.blocks.some((block) => block.family === family),
        family,
      ).toBe(true);
    expect(new Set(KIT_CATALOGUE.blocks.map((block) => block.type)).size).toBe(
      KIT_CATALOGUE.blocks.length,
    );
  });

  it("has a pure renderer for every block and no block without one", () => {
    expect(Object.keys(BLOCK_RENDERERS).sort()).toEqual(
      KIT_CATALOGUE.blocks.map((block) => block.type).sort(),
    );
  });

  it("never takes HTML or code, and every text slot has a length limit", () => {
    const scalars = (block: BlockDefinition) =>
      block.slots.flatMap((slot) => (slot.kind === "list" ? slot.item : [slot]));
    for (const block of KIT_CATALOGUE.blocks)
      for (const slot of scalars(block)) {
        expect(
          /html|markup|^script|^css|^style|^js$/i.test(slot.name),
          `${block.type}.${slot.name}`,
        ).toBe(false);
        if (slot.kind === "text" || slot.kind === "longtext")
          expect(slot.maxChars, `${block.type}.${slot.name}`).toBeDefined();
      }
  });

  it("lets a model fill a list without losing a required field only code fills", () => {
    for (const block of KIT_CATALOGUE.blocks)
      for (const slot of block.slots)
        if (slot.kind === "list" && slot.filledBy === "model")
          for (const field of slot.item)
            expect(
              field.filledBy === "model" || !field.required,
              `${block.type}.${slot.name}.${field.name}`,
            ).toBe(true);
  });

  it("marks proof blocks as possible sample content and gives every app block scenarios", () => {
    for (const block of KIT_CATALOGUE.blocks.filter((candidate) => candidate.family === "proof"))
      expect(block.mayBeSample, block.type).toBe(true);
    for (const block of KIT_CATALOGUE.blocks.filter((candidate) => candidate.family === "app")) {
      expect(block.scenarios?.length ?? 0, block.type).toBeGreaterThan(0);
      expect(
        block.slots.some((slot) => slot.kind === "collection-ref"),
        block.type,
      ).toBe(true);
    }
  });

  it("is a superset of every released minor of the same major", () => {
    const path = `${SNAPSHOTS}${KIT_VERSION.split(".").slice(0, 2).join(".")}.json`;
    if (process.env.UPDATE_KIT_CATALOGUE === "1" || !existsSync(path))
      writeFileSync(path, `${JSON.stringify(KIT_CATALOGUE, null, 2)}\n`);
    const releases = readdirSync(SNAPSHOTS).filter(
      (file) => file.startsWith(`${String(KIT_MAJOR)}.`) && file.endsWith(".json"),
    );
    expect(releases.length).toBeGreaterThan(0);
    for (const file of releases) {
      const previous = KitCatalogueSchema.parse(
        JSON.parse(readFileSync(`${SNAPSHOTS}${file}`, "utf8")),
      );
      expect(supersetProblems(previous, KIT_CATALOGUE), file).toEqual([]);
    }
  });

  it("notices a narrowed catalogue", () => {
    const narrowed: KitCatalogue = {
      ...KIT_CATALOGUE,
      blocks: KIT_CATALOGUE.blocks
        .slice(1)
        .map((block) => (block.type === "hero" ? { ...block, variants: ["split"] } : block)),
      themes: KIT_CATALOGUE.themes.slice(1),
      icons: KIT_CATALOGUE.icons.slice(1),
    };
    const problems = supersetProblems(KIT_CATALOGUE, narrowed);
    expect(problems).toEqual(
      expect.arrayContaining([
        "block section-nav removed",
        "hero variant centered removed",
        "theme paper removed",
      ]),
    );
  });
});
