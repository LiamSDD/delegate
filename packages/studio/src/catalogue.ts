import { z } from "zod";

import { AppScenarioSchema } from "./app";
import { ArchetypeSchema, KitVersionSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";
import { parseStudioLink } from "./links";
import {
  RequirementKindSchema,
  SlotNameSchema,
  type Block,
  type ProjectSpec,
  type ScalarSlot,
  type SlotItem,
  type Slots,
  type SlotValue,
} from "./spec";

const TokenIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

export const SCALAR_SLOT_KINDS = [
  "text",
  "longtext",
  "link",
  "enum",
  "number",
  "boolean",
  "icon",
  "page-ref",
  "collection-ref",
  "dataset-ref",
  "field-ref",
  "feature-ref",
] as const;
export const ScalarSlotKindSchema = z.enum(SCALAR_SLOT_KINDS);
export type ScalarSlotKind = z.infer<typeof ScalarSlotKindSchema>;

export const FILLERS = ["model", "code"] as const;

const scalarDefinition = {
  name: SlotNameSchema,
  kind: ScalarSlotKindSchema,
  label: z.string().trim().min(1).max(80),
  required: z.boolean(),
  maxChars: z.number().int().positive().max(STUDIO_LIMITS.slotTextChars).optional(),
  options: z.array(TokenIdSchema).min(1).max(24).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  filledBy: z.enum(FILLERS),
  fallback: z.union([z.string().max(400), z.number(), z.boolean()]).optional(),
};

export const ScalarSlotDefinitionSchema = z.strictObject(scalarDefinition);
export type ScalarSlotDefinition = z.infer<typeof ScalarSlotDefinitionSchema>;

export const ListSlotDefinitionSchema = z.strictObject({
  name: SlotNameSchema,
  kind: z.literal("list"),
  label: z.string().trim().min(1).max(80),
  required: z.boolean(),
  minItems: z.number().int().nonnegative().max(STUDIO_LIMITS.listItems),
  maxItems: z.number().int().positive().max(STUDIO_LIMITS.listItems),
  item: z.array(ScalarSlotDefinitionSchema).min(1).max(STUDIO_LIMITS.listItemFields),
  filledBy: z.enum(FILLERS),
});
export type ListSlotDefinition = z.infer<typeof ListSlotDefinitionSchema>;

export const SlotDefinitionSchema = z.union([ScalarSlotDefinitionSchema, ListSlotDefinitionSchema]);
export type SlotDefinition = z.infer<typeof SlotDefinitionSchema>;

export const BLOCK_FAMILIES = [
  "navigation",
  "hero",
  "content",
  "proof",
  "commerce",
  "form",
  "data",
  "app",
  "docs",
  "ai",
  "footer",
] as const;

export const BlockDefinitionSchema = z.strictObject({
  type: TokenIdSchema,
  family: z.enum(BLOCK_FAMILIES),
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(240),
  variants: z.array(TokenIdSchema).min(1).max(8),
  slots: z.array(SlotDefinitionSchema).max(STUDIO_LIMITS.slotsPerBlock),
  satisfies: z.array(RequirementKindSchema).max(6),
  archetypes: z.array(ArchetypeSchema).min(1),
  interactive: z.boolean(),
  mayBeSample: z.boolean(),
  maxPerPage: z.number().int().positive().max(STUDIO_LIMITS.blocksPerPage).optional(),
  scenarios: z.array(AppScenarioSchema).max(6).optional(),
});
export type BlockDefinition = z.infer<typeof BlockDefinitionSchema>;

export const ThemeDefinitionSchema = z.strictObject({
  id: TokenIdSchema,
  name: z.string().trim().min(1).max(40),
  mode: z.enum(["light", "dark"]),
  accents: z.array(TokenIdSchema).min(1).max(12),
  minContrast: z.number().min(4.5).max(21),
});
export type ThemeDefinition = z.infer<typeof ThemeDefinitionSchema>;

export const KitCatalogueSchema = z.strictObject({
  kitVersion: KitVersionSchema,
  blocks: z.array(BlockDefinitionSchema).min(1).max(80),
  themes: z.array(ThemeDefinitionSchema).min(1).max(16),
  fonts: z.array(TokenIdSchema).max(12),
  icons: z.array(TokenIdSchema).max(200),
});
export type KitCatalogue = z.infer<typeof KitCatalogueSchema>;

export function blockDefinition(
  catalogue: KitCatalogue,
  type: string,
): BlockDefinition | undefined {
  return catalogue.blocks.find((block) => block.type === type);
}

export const SPEC_ISSUE_CODES = [
  "unknown_block_type",
  "unknown_variant",
  "unknown_slot",
  "missing_slot",
  "wrong_slot_type",
  "slot_too_long",
  "slot_out_of_range",
  "option_not_allowed",
  "link_not_allowed",
  "unknown_reference",
  "list_size",
  "unknown_theme",
  "unknown_token",
  "kit_version_mismatch",
  "duplicate_id",
  "duplicate_path",
  "too_many_blocks",
  "too_many_of_block",
  "missing_home_page",
  "spec_too_large",
  "block_not_for_archetype",
  "dataset_missing",
] as const;
export type SpecIssueCode = (typeof SPEC_ISSUE_CODES)[number];

export interface SpecIssue {
  code: SpecIssueCode;
  message: string;
  pageId?: string;
  blockId?: string;
  slot?: string;
}

interface Scope {
  spec: ProjectSpec;
  catalogue: KitCatalogue;
}

function scalarIssue(
  definition: ScalarSlotDefinition,
  value: ScalarSlot,
  scope: Scope,
): { code: SpecIssueCode; message: string } | null {
  const fail = (code: SpecIssueCode, message: string) => ({ code, message });
  switch (definition.kind) {
    case "number": {
      if (typeof value !== "number") return fail("wrong_slot_type", "expects a number");
      if (definition.min !== undefined && value < definition.min)
        return fail("slot_out_of_range", `is below ${String(definition.min)}`);
      if (definition.max !== undefined && value > definition.max)
        return fail("slot_out_of_range", `is above ${String(definition.max)}`);
      return null;
    }
    case "boolean":
      return typeof value === "boolean" ? null : fail("wrong_slot_type", "expects true or false");
    default:
      break;
  }
  if (typeof value !== "string") return fail("wrong_slot_type", "expects text");
  const max = definition.maxChars ?? (definition.kind === "longtext" ? 1_200 : 160);
  if (value.length > max) return fail("slot_too_long", `is longer than ${String(max)} characters`);
  switch (definition.kind) {
    case "enum":
      return definition.options?.includes(value) === true
        ? null
        : fail("option_not_allowed", `must be one of ${(definition.options ?? []).join(", ")}`);
    case "icon":
      return scope.catalogue.icons.includes(value)
        ? null
        : fail("unknown_token", "is not an icon of this kit");
    case "link": {
      const parsed = parseStudioLink(value);
      if (!parsed.ok) return fail("link_not_allowed", `is not an allowed link (${parsed.reason})`);
      if (parsed.link.kind !== "page") return null;
      const pageId = parsed.link.pageId;
      return scope.spec.pages.some((page) => page.id === pageId)
        ? null
        : fail("unknown_reference", `points at unknown page ${pageId}`);
    }
    case "page-ref":
      return scope.spec.pages.some((page) => page.id === value)
        ? null
        : fail("unknown_reference", `points at unknown page ${value}`);
    case "collection-ref":
      return scope.spec.collections.some((collection) => collection.id === value)
        ? null
        : fail("unknown_reference", `points at unknown collection ${value}`);
    case "dataset-ref":
      return scope.spec.datasets.some((dataset) => dataset.id === value)
        ? null
        : fail("unknown_reference", `points at unknown dataset ${value}`);
    case "feature-ref":
      return scope.spec.aiFeatures.some((feature) => feature.id === value)
        ? null
        : fail("unknown_reference", `points at unknown AI feature ${value}`);
    case "field-ref": {
      const known =
        scope.spec.collections.some((collection) =>
          collection.fields.some((field) => field.id === value),
        ) ||
        scope.spec.datasets.some((dataset) =>
          dataset.columns.some((column) => column.id === value),
        );
      return known ? null : fail("unknown_reference", `points at unknown field ${value}`);
    }
    case "text":
    case "longtext":
      return null;
  }
}

function isItemList(value: SlotValue): value is SlotItem[] {
  return Array.isArray(value);
}

export function validateSlots(
  definition: BlockDefinition,
  slots: Slots,
  scope: Scope,
  options: { partial?: boolean } = {},
): { code: SpecIssueCode; message: string; slot?: string }[] {
  const issues: { code: SpecIssueCode; message: string; slot?: string }[] = [];
  const known = new Map(definition.slots.map((slot) => [slot.name, slot]));
  for (const name of Object.keys(slots))
    if (!known.has(name))
      issues.push({
        code: "unknown_slot",
        message: `${definition.type} has no slot ${name}`,
        slot: name,
      });
  for (const slot of definition.slots) {
    const value = slots[slot.name];
    if (value === undefined) {
      if (slot.required && options.partial !== true)
        issues.push({ code: "missing_slot", message: `${slot.name} is required`, slot: slot.name });
      continue;
    }
    if (slot.kind === "list") {
      if (!isItemList(value)) {
        issues.push({
          code: "wrong_slot_type",
          message: `${slot.name} expects a list`,
          slot: slot.name,
        });
        continue;
      }
      if (value.length < slot.minItems || value.length > slot.maxItems)
        issues.push({
          code: "list_size",
          message: `${slot.name} needs ${String(slot.minItems)} to ${String(slot.maxItems)} items`,
          slot: slot.name,
        });
      const fields = new Map(slot.item.map((field) => [field.name, field]));
      value.forEach((item, index) => {
        for (const key of Object.keys(item))
          if (!fields.has(key))
            issues.push({
              code: "unknown_slot",
              message: `${slot.name}[${String(index)}] has no field ${key}`,
              slot: slot.name,
            });
        for (const field of slot.item) {
          const fieldValue = item[field.name];
          if (fieldValue === undefined) {
            if (field.required)
              issues.push({
                code: "missing_slot",
                message: `${slot.name}[${String(index)}].${field.name} is required`,
                slot: slot.name,
              });
            continue;
          }
          const issue = scalarIssue(field, fieldValue, scope);
          if (issue !== null)
            issues.push({
              code: issue.code,
              message: `${slot.name}[${String(index)}].${field.name} ${issue.message}`,
              slot: slot.name,
            });
        }
      });
      continue;
    }
    if (isItemList(value)) {
      issues.push({
        code: "wrong_slot_type",
        message: `${slot.name} expects one value`,
        slot: slot.name,
      });
      continue;
    }
    const issue = scalarIssue(slot, value, scope);
    if (issue !== null)
      issues.push({ code: issue.code, message: `${slot.name} ${issue.message}`, slot: slot.name });
  }
  return issues;
}

function blockIssues(block: Block, pageId: string, scope: Scope): SpecIssue[] {
  const where = { pageId, blockId: block.id };
  const definition = blockDefinition(scope.catalogue, block.type);
  if (definition === undefined)
    return [{ code: "unknown_block_type", message: `Unknown block type ${block.type}`, ...where }];
  const issues: SpecIssue[] = [];
  if (block.variant !== undefined && !definition.variants.includes(block.variant))
    issues.push({
      code: "unknown_variant",
      message: `${block.type} has no variant ${block.variant}`,
      ...where,
    });
  if (!definition.archetypes.includes(scope.spec.archetype))
    issues.push({
      code: "block_not_for_archetype",
      message: `${block.type} is not available for ${scope.spec.archetype} projects`,
      ...where,
    });
  for (const issue of validateSlots(definition, block.slots, scope))
    issues.push({ ...issue, ...where });
  return issues;
}

export function specBytes(spec: ProjectSpec): number {
  return new TextEncoder().encode(JSON.stringify(spec)).byteLength;
}

export function kitCompatible(specKitVersion: string, catalogueKitVersion: string): boolean {
  return specKitVersion.split(".")[0] === catalogueKitVersion.split(".")[0];
}

export function validateSpec(spec: ProjectSpec, catalogue: KitCatalogue): SpecIssue[] {
  const scope = { spec, catalogue };
  const issues: SpecIssue[] = [];
  if (!kitCompatible(spec.kitVersion, catalogue.kitVersion))
    issues.push({
      code: "kit_version_mismatch",
      message: `The spec targets kit ${spec.kitVersion}, the catalogue is ${catalogue.kitVersion}`,
    });
  const theme = catalogue.themes.find((candidate) => candidate.id === spec.theme.themeId);
  if (theme === undefined)
    issues.push({ code: "unknown_theme", message: `Unknown theme ${spec.theme.themeId}` });
  else if (spec.theme.accent !== undefined && !theme.accents.includes(spec.theme.accent))
    issues.push({
      code: "unknown_token",
      message: `Theme ${theme.id} has no accent ${spec.theme.accent}`,
    });
  if (spec.theme.font !== undefined && !catalogue.fonts.includes(spec.theme.font))
    issues.push({ code: "unknown_token", message: `Unknown font ${spec.theme.font}` });

  const pageIds = new Set<string>();
  const paths = new Set<string>();
  let blocks = 0;
  for (const page of spec.pages) {
    if (pageIds.has(page.id))
      issues.push({
        code: "duplicate_id",
        message: `Duplicate page id ${page.id}`,
        pageId: page.id,
      });
    pageIds.add(page.id);
    if (paths.has(page.path))
      issues.push({
        code: "duplicate_path",
        message: `Duplicate page path ${page.path}`,
        pageId: page.id,
      });
    paths.add(page.path);
    const blockIds = new Set<string>();
    const perType = new Map<string, number>();
    for (const block of page.blocks) {
      blocks += 1;
      if (blockIds.has(block.id))
        issues.push({
          code: "duplicate_id",
          message: `Duplicate block id ${block.id}`,
          pageId: page.id,
          blockId: block.id,
        });
      blockIds.add(block.id);
      perType.set(block.type, (perType.get(block.type) ?? 0) + 1);
      issues.push(...blockIssues(block, page.id, scope));
    }
    for (const [type, count] of perType) {
      const limit = blockDefinition(catalogue, type)?.maxPerPage;
      if (limit !== undefined && count > limit)
        issues.push({
          code: "too_many_of_block",
          message: `${type} appears ${String(count)} times on ${page.id}; at most ${String(limit)}`,
          pageId: page.id,
        });
    }
  }
  if (spec.pages.length > 0 && !paths.has("/"))
    issues.push({ code: "missing_home_page", message: "No page has the path /" });
  if (blocks > STUDIO_LIMITS.blocks)
    issues.push({
      code: "too_many_blocks",
      message: `${String(blocks)} blocks; at most ${String(STUDIO_LIMITS.blocks)}`,
    });
  const bytes = specBytes(spec);
  if (bytes > STUDIO_LIMITS.specBytes)
    issues.push({
      code: "spec_too_large",
      message: `The spec is ${String(bytes)} bytes; at most ${String(STUDIO_LIMITS.specBytes)}`,
    });
  return issues;
}

function scalarSchema(definition: ScalarSlotDefinition): z.ZodType<ScalarSlot> {
  switch (definition.kind) {
    case "number": {
      let schema = z.number();
      if (definition.min !== undefined) schema = schema.min(definition.min);
      if (definition.max !== undefined) schema = schema.max(definition.max);
      return schema;
    }
    case "boolean":
      return z.boolean();
    case "enum":
      return z.enum(definition.options ?? []);
    default:
      return z
        .string()
        .trim()
        .min(definition.required ? 1 : 0)
        .max(definition.maxChars ?? (definition.kind === "longtext" ? 1_200 : 160));
  }
}

export function modelSlotDefinitions(definition: BlockDefinition): SlotDefinition[] {
  return definition.slots.filter((slot) => slot.filledBy === "model");
}

export function modelSlotsSchema(definition: BlockDefinition): z.ZodType<Slots> {
  const shape: Record<string, z.ZodType> = {};
  for (const slot of modelSlotDefinitions(definition)) {
    if (slot.kind === "list") {
      const item: Record<string, z.ZodType> = {};
      for (const field of slot.item.filter((candidate) => candidate.filledBy === "model"))
        item[field.name] = field.required ? scalarSchema(field) : scalarSchema(field).optional();
      const list = z.array(z.strictObject(item)).min(slot.minItems).max(slot.maxItems);
      shape[slot.name] = slot.required ? list : list.optional();
      continue;
    }
    shape[slot.name] = slot.required ? scalarSchema(slot) : scalarSchema(slot).optional();
  }
  return z.strictObject(shape) as unknown as z.ZodType<Slots>;
}
