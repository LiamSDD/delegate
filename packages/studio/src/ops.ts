import { z } from "zod";

import { ArchetypeSchema, SlugSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";
import {
  AiFeatureSchema,
  AssistantConfigSchema,
  BlockSchema,
  CollectionSchema,
  DatasetSchema,
  DesignSpecSchema,
  FillSourceSchema,
  PagePathSchema,
  ProjectContextSchema,
  RequirementSchema,
  SITE_DESCRIPTION_CHARS,
  SlotsSchema,
  UnsupportedRequestSchema,
  blockCount,
  type Page,
  type ProjectSpec,
} from "./spec";

const index = z.number().int().nonnegative().max(STUDIO_LIMITS.blocksPerPage);

const PageShellSchema = z.strictObject({
  id: SlugSchema,
  path: PagePathSchema,
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).optional(),
  showInNav: z.boolean(),
});

export const SpecOpSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("set_meta"),
    name: z.string().trim().min(1).max(STUDIO_LIMITS.nameChars).optional(),
    archetype: ArchetypeSchema.optional(),
    language: z
      .string()
      .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/)
      .optional(),
    description: z.string().trim().max(SITE_DESCRIPTION_CHARS).optional(),
  }),
  z.strictObject({ op: z.literal("set_context"), context: ProjectContextSchema }),
  z.strictObject({ op: z.literal("set_theme"), theme: DesignSpecSchema.partial() }),
  z.strictObject({ op: z.literal("add_page"), page: PageShellSchema, index: index.optional() }),
  z.strictObject({
    op: z.literal("update_page"),
    pageId: SlugSchema,
    path: PagePathSchema.optional(),
    title: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(200).optional(),
    showInNav: z.boolean().optional(),
  }),
  z.strictObject({ op: z.literal("remove_page"), pageId: SlugSchema }),
  z.strictObject({ op: z.literal("move_page"), pageId: SlugSchema, index }),
  z.strictObject({
    op: z.literal("add_block"),
    pageId: SlugSchema,
    block: BlockSchema,
    index: index.optional(),
  }),
  z.strictObject({ op: z.literal("remove_block"), pageId: SlugSchema, blockId: SlugSchema }),
  z.strictObject({
    op: z.literal("move_block"),
    pageId: SlugSchema,
    blockId: SlugSchema,
    toPageId: SlugSchema.optional(),
    index,
  }),
  z.strictObject({
    op: z.literal("set_slots"),
    pageId: SlugSchema,
    blockId: SlugSchema,
    slots: SlotsSchema,
    source: FillSourceSchema,
    sample: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal("set_variant"),
    pageId: SlugSchema,
    blockId: SlugSchema,
    variant: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  }),
  z.strictObject({ op: z.literal("set_collection"), collection: CollectionSchema }),
  z.strictObject({ op: z.literal("remove_collection"), collectionId: SlugSchema }),
  z.strictObject({ op: z.literal("set_dataset"), dataset: DatasetSchema }),
  z.strictObject({ op: z.literal("remove_dataset"), datasetId: SlugSchema }),
  z.strictObject({ op: z.literal("set_assistant"), assistant: AssistantConfigSchema }),
  z.strictObject({ op: z.literal("set_ai_feature"), feature: AiFeatureSchema }),
  z.strictObject({ op: z.literal("remove_ai_feature"), featureId: SlugSchema }),
  z.strictObject({
    op: z.literal("set_requirements"),
    requirements: z.array(RequirementSchema).max(STUDIO_LIMITS.requirements),
    unsupported: z.array(UnsupportedRequestSchema).max(STUDIO_LIMITS.requirements).optional(),
  }),
]);
export type SpecOp = z.infer<typeof SpecOpSchema>;
export type SpecOpKind = SpecOp["op"];

export const SPEC_OP_KINDS: SpecOpKind[] = SpecOpSchema.options.map(
  (option) => option.shape.op.value,
);

export const OP_ISSUE_CODES = [
  "unknown_page",
  "unknown_block",
  "duplicate_page",
  "duplicate_path",
  "duplicate_block",
  "too_many_pages",
  "too_many_blocks",
  "too_many_collections",
  "too_many_datasets",
  "too_many_features",
  "unknown_collection",
  "unknown_dataset",
  "unknown_feature",
  "last_page",
] as const;
export type OpIssueCode = (typeof OP_ISSUE_CODES)[number];

export interface OpIssue {
  index: number;
  op: SpecOpKind;
  code: OpIssueCode;
  message: string;
}

export type ApplyOpsResult =
  { ok: true; spec: ProjectSpec; applied: number } | { ok: false; issues: OpIssue[] };

function insertAt<T>(items: readonly T[], item: T, at: number | undefined): T[] {
  const position = at === undefined ? items.length : Math.min(at, items.length);
  return [...items.slice(0, position), item, ...items.slice(position)];
}

function upsert<T extends { id: string }>(items: readonly T[], item: T): T[] {
  return items.some((existing) => existing.id === item.id)
    ? items.map((existing) => (existing.id === item.id ? item : existing))
    : [...items, item];
}

function withDescription(spec: ProjectSpec, description: string | undefined): ProjectSpec {
  if (description === undefined) return spec;
  const { description: _previous, ...rest } = spec;
  const trimmed = description.trim();
  return trimmed === "" ? rest : { ...rest, description: trimmed };
}

function applyOne(
  spec: ProjectSpec,
  op: SpecOp,
): ProjectSpec | { code: OpIssueCode; message: string } {
  const fail = (code: OpIssueCode, message: string) => ({ code, message });
  const page = (pageId: string): Page | undefined => spec.pages.find((p) => p.id === pageId);
  const withPage = (pageId: string, update: (current: Page) => Page): ProjectSpec => ({
    ...spec,
    pages: spec.pages.map((current) => (current.id === pageId ? update(current) : current)),
  });

  switch (op.op) {
    case "set_meta":
      return {
        ...withDescription(spec, op.description),
        ...(op.name === undefined ? {} : { name: op.name }),
        ...(op.archetype === undefined ? {} : { archetype: op.archetype }),
        ...(op.language === undefined ? {} : { language: op.language }),
      };
    case "set_context":
      return { ...spec, context: op.context };
    case "set_theme":
      return { ...spec, theme: DesignSpecSchema.parse({ ...spec.theme, ...op.theme }) };
    case "add_page":
      if (page(op.page.id) !== undefined)
        return fail("duplicate_page", `Page ${op.page.id} already exists`);
      if (spec.pages.some((existing) => existing.path === op.page.path))
        return fail("duplicate_path", `Path ${op.page.path} is already used`);
      if (spec.pages.length >= STUDIO_LIMITS.pages)
        return fail("too_many_pages", `At most ${String(STUDIO_LIMITS.pages)} pages`);
      return { ...spec, pages: insertAt(spec.pages, { ...op.page, blocks: [] }, op.index) };
    case "update_page": {
      if (page(op.pageId) === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (
        op.path !== undefined &&
        spec.pages.some((existing) => existing.id !== op.pageId && existing.path === op.path)
      )
        return fail("duplicate_path", `Path ${op.path} is already used`);
      return withPage(op.pageId, (current) => ({
        ...current,
        ...(op.path === undefined ? {} : { path: op.path }),
        ...(op.title === undefined ? {} : { title: op.title }),
        ...(op.description === undefined ? {} : { description: op.description }),
        ...(op.showInNav === undefined ? {} : { showInNav: op.showInNav }),
      }));
    }
    case "remove_page":
      if (page(op.pageId) === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (spec.pages.length === 1) return fail("last_page", "A project keeps at least one page");
      return { ...spec, pages: spec.pages.filter((existing) => existing.id !== op.pageId) };
    case "move_page": {
      const moving = page(op.pageId);
      if (moving === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      return {
        ...spec,
        pages: insertAt(
          spec.pages.filter((existing) => existing.id !== op.pageId),
          moving,
          op.index,
        ),
      };
    }
    case "add_block": {
      const target = page(op.pageId);
      if (target === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (target.blocks.some((block) => block.id === op.block.id))
        return fail("duplicate_block", `Block ${op.block.id} already exists on ${op.pageId}`);
      if (
        target.blocks.length >= STUDIO_LIMITS.blocksPerPage ||
        blockCount(spec) >= STUDIO_LIMITS.blocks
      )
        return fail("too_many_blocks", "The block limit is reached");
      return withPage(op.pageId, (current) => ({
        ...current,
        blocks: insertAt(current.blocks, op.block, op.index),
      }));
    }
    case "remove_block": {
      const target = page(op.pageId);
      if (target === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (!target.blocks.some((block) => block.id === op.blockId))
        return fail("unknown_block", `No block ${op.blockId} on ${op.pageId}`);
      return withPage(op.pageId, (current) => ({
        ...current,
        blocks: current.blocks.filter((block) => block.id !== op.blockId),
      }));
    }
    case "move_block": {
      const from = page(op.pageId);
      const to = page(op.toPageId ?? op.pageId);
      if (from === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (to === undefined) return fail("unknown_page", `No page ${op.toPageId ?? op.pageId}`);
      const moving = from.blocks.find((block) => block.id === op.blockId);
      if (moving === undefined)
        return fail("unknown_block", `No block ${op.blockId} on ${op.pageId}`);
      if (from.id !== to.id) {
        if (to.blocks.some((block) => block.id === op.blockId))
          return fail("duplicate_block", `Block ${op.blockId} already exists on ${to.id}`);
        if (to.blocks.length >= STUDIO_LIMITS.blocksPerPage)
          return fail("too_many_blocks", "The block limit is reached");
      }
      const removed = withPage(from.id, (current) => ({
        ...current,
        blocks: current.blocks.filter((block) => block.id !== op.blockId),
      }));
      return {
        ...removed,
        pages: removed.pages.map((current) =>
          current.id === to.id
            ? { ...current, blocks: insertAt(current.blocks, moving, op.index) }
            : current,
        ),
      };
    }
    case "set_slots":
    case "set_variant": {
      const target = page(op.pageId);
      if (target === undefined) return fail("unknown_page", `No page ${op.pageId}`);
      if (!target.blocks.some((block) => block.id === op.blockId))
        return fail("unknown_block", `No block ${op.blockId} on ${op.pageId}`);
      return withPage(op.pageId, (current) => ({
        ...current,
        blocks: current.blocks.map((block) => {
          if (block.id !== op.blockId) return block;
          if (op.op === "set_variant") return { ...block, variant: op.variant };
          const { sample: _previous, ...rest } = block;
          return {
            ...rest,
            slots: { ...block.slots, ...op.slots },
            source: op.source,
            ...(op.sample === true ? { sample: true } : {}),
          };
        }),
      }));
    }
    case "set_collection":
      if (
        !spec.collections.some((existing) => existing.id === op.collection.id) &&
        spec.collections.length >= STUDIO_LIMITS.collections
      )
        return fail("too_many_collections", "The collection limit is reached");
      return { ...spec, collections: upsert(spec.collections, op.collection) };
    case "remove_collection":
      if (!spec.collections.some((existing) => existing.id === op.collectionId))
        return fail("unknown_collection", `No collection ${op.collectionId}`);
      return {
        ...spec,
        collections: spec.collections.filter((existing) => existing.id !== op.collectionId),
      };
    case "set_dataset":
      if (
        !spec.datasets.some((existing) => existing.id === op.dataset.id) &&
        spec.datasets.length >= STUDIO_LIMITS.datasets
      )
        return fail("too_many_datasets", "The dataset limit is reached");
      return { ...spec, datasets: upsert(spec.datasets, op.dataset) };
    case "remove_dataset":
      if (!spec.datasets.some((existing) => existing.id === op.datasetId))
        return fail("unknown_dataset", `No dataset ${op.datasetId}`);
      return {
        ...spec,
        datasets: spec.datasets.filter((existing) => existing.id !== op.datasetId),
      };
    case "set_assistant":
      return { ...spec, assistant: op.assistant };
    case "set_ai_feature":
      if (
        !spec.aiFeatures.some((existing) => existing.id === op.feature.id) &&
        spec.aiFeatures.length >= STUDIO_LIMITS.aiFeatures
      )
        return fail("too_many_features", "The AI feature limit is reached");
      return { ...spec, aiFeatures: upsert(spec.aiFeatures, op.feature) };
    case "remove_ai_feature":
      if (!spec.aiFeatures.some((existing) => existing.id === op.featureId))
        return fail("unknown_feature", `No AI feature ${op.featureId}`);
      return {
        ...spec,
        aiFeatures: spec.aiFeatures.filter((existing) => existing.id !== op.featureId),
      };
    case "set_requirements":
      return {
        ...spec,
        requirements: op.requirements,
        ...(op.unsupported === undefined ? {} : { unsupported: op.unsupported }),
      };
  }
}

export function applyOps(
  spec: ProjectSpec,
  ops: readonly SpecOp[],
  options: { skipInvalid?: boolean } = {},
): ApplyOpsResult {
  let current = spec;
  let applied = 0;
  const issues: OpIssue[] = [];
  ops.forEach((op, position) => {
    const next = applyOne(current, op);
    if ("code" in next) {
      issues.push({ index: position, op: op.op, code: next.code, message: next.message });
      return;
    }
    current = next;
    applied += 1;
  });
  if (issues.length > 0 && options.skipInvalid !== true) return { ok: false, issues };
  return { ok: true, spec: current, applied };
}

export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

export interface TouchedBlock {
  pageId: string;
  blockId: string;
}

export function touchedBlocks(ops: readonly SpecOp[]): TouchedBlock[] {
  const seen = new Map<string, TouchedBlock>();
  for (const op of ops) {
    const ref =
      op.op === "add_block"
        ? { pageId: op.pageId, blockId: op.block.id }
        : op.op === "set_slots" || op.op === "set_variant" || op.op === "remove_block"
          ? { pageId: op.pageId, blockId: op.blockId }
          : op.op === "move_block"
            ? { pageId: op.toPageId ?? op.pageId, blockId: op.blockId }
            : null;
    if (ref !== null) seen.set(`${ref.pageId}/${ref.blockId}`, ref);
  }
  return [...seen.values()];
}
