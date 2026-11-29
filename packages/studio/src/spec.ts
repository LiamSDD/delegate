import { z } from "zod";

import { ArchetypeSchema, KitVersionSchema, Sha256Schema, SlugSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";

const L = STUDIO_LIMITS;

export const SPEC_SCHEMA_VERSION = 1 as const;

export const SlotNameSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);
export const ScalarSlotSchema = z.union([z.string().max(L.slotTextChars), z.number(), z.boolean()]);
export type ScalarSlot = z.infer<typeof ScalarSlotSchema>;

export const SlotItemSchema = z
  .record(SlotNameSchema, ScalarSlotSchema)
  .refine((item) => Object.keys(item).length <= L.listItemFields, "Too many fields in a list item");
export type SlotItem = z.infer<typeof SlotItemSchema>;

export const SlotValueSchema = z.union([
  ScalarSlotSchema,
  z.array(SlotItemSchema).max(L.listItems),
]);
export type SlotValue = z.infer<typeof SlotValueSchema>;

export const SlotsSchema = z
  .record(SlotNameSchema, SlotValueSchema)
  .refine((slots) => Object.keys(slots).length <= L.slotsPerBlock, "Too many slots in a block");
export type Slots = z.infer<typeof SlotsSchema>;

export const FILL_SOURCES = ["model", "default", "user"] as const;
export const FillSourceSchema = z.enum(FILL_SOURCES);
export type FillSource = z.infer<typeof FillSourceSchema>;

export const REQUIREMENT_KINDS = [
  "hero",
  "about",
  "services",
  "pricing",
  "testimonials",
  "faq",
  "contact",
  "booking",
  "gallery",
  "team",
  "articles",
  "docs",
  "search",
  "signup",
  "data-table",
  "chart",
  "tracker",
  "board",
  "calendar",
  "assistant",
  "ai-feature",
  "multi-page",
  "other",
] as const;
export const RequirementKindSchema = z.enum(REQUIREMENT_KINDS);
export type RequirementKind = z.infer<typeof RequirementKindSchema>;

export const UNSUPPORTED_FEATURES = [
  "accounts",
  "payments",
  "server-database",
  "file-uploads",
  "multi-user",
  "custom-backend",
  "third-party-scripts",
  "email-sending",
  "native-app",
  "brand-clone",
  "custom-code",
] as const;
export const UnsupportedFeatureSchema = z.enum(UNSUPPORTED_FEATURES);
export type UnsupportedFeature = z.infer<typeof UnsupportedFeatureSchema>;

export const REQUIREMENT_STATUSES = ["planned", "met", "unmet"] as const;

export const RequirementSchema = z.strictObject({
  id: SlugSchema,
  kind: RequirementKindSchema,
  text: z.string().trim().min(1).max(160),
  status: z.enum(REQUIREMENT_STATUSES),
  pageId: SlugSchema.optional(),
  blockId: SlugSchema.optional(),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const UnsupportedRequestSchema = z.strictObject({
  feature: UnsupportedFeatureSchema,
  text: z.string().trim().min(1).max(160),
  alternative: z.string().trim().min(1).max(200),
});
export type UnsupportedRequest = z.infer<typeof UnsupportedRequestSchema>;

export const ContentFactSchema = z.strictObject({
  id: z.string().regex(/^f\d{1,3}$/),
  text: z.string().trim().min(1).max(300),
  sourceUrl: z.url().max(500).optional(),
  sourceTitle: z.string().trim().min(1).max(160).optional(),
});
export type ContentFact = z.infer<typeof ContentFactSchema>;

export const ContentPackSchema = z.strictObject({
  fromRunId: z.uuid().optional(),
  facts: z.array(ContentFactSchema).max(L.contentFacts),
});
export type ContentPack = z.infer<typeof ContentPackSchema>;

export const BRIEF_FITS = ["supported", "partial", "unsupported"] as const;
export const TONES = ["plain", "warm", "professional", "playful", "technical"] as const;

export const ProductBriefSchema = z.strictObject({
  name: z.string().trim().min(1).max(L.nameChars),
  archetype: ArchetypeSchema,
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  audience: z.string().trim().max(200),
  purpose: z.string().trim().min(1).max(300),
  tone: z.enum(TONES),
  requirements: z.array(RequirementSchema).max(L.requirements),
  unsupported: z.array(UnsupportedRequestSchema).max(L.requirements),
  fit: z.enum(BRIEF_FITS),
  source: z.enum(["model", "default"]),
});
export type ProductBrief = z.infer<typeof ProductBriefSchema>;

const TokenIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

export const DesignSpecSchema = z.strictObject({
  themeId: TokenIdSchema,
  accent: TokenIdSchema.optional(),
  font: TokenIdSchema.optional(),
  radius: z.enum(["none", "sm", "md", "lg"]).optional(),
  density: z.enum(["compact", "regular", "airy"]).optional(),
});
export type DesignSpec = z.infer<typeof DesignSpecSchema>;

export const BlockSchema = z.strictObject({
  id: SlugSchema,
  type: TokenIdSchema,
  variant: TokenIdSchema.optional(),
  slots: SlotsSchema,
  source: FillSourceSchema,
  sample: z.boolean().optional(),
});
export type Block = z.infer<typeof BlockSchema>;

export const PagePathSchema = z.string().regex(/^\/(?:[a-z0-9][a-z0-9-]{0,31})?$/);

export const PageSchema = z.strictObject({
  id: SlugSchema,
  path: PagePathSchema,
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).optional(),
  showInNav: z.boolean(),
  blocks: z.array(BlockSchema).max(L.blocksPerPage),
});
export type Page = z.infer<typeof PageSchema>;

export const FIELD_TYPES = ["text", "number", "date", "boolean", "select"] as const;

export const CollectionFieldSchema = z.strictObject({
  id: SlotNameSchema,
  label: z.string().trim().min(1).max(60),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().optional(),
  options: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  computed: z.string().trim().min(1).max(200).optional(),
});
export type CollectionField = z.infer<typeof CollectionFieldSchema>;

export const CollectionSchema = z.strictObject({
  id: SlugSchema,
  name: z.string().trim().min(1).max(60),
  fields: z.array(CollectionFieldSchema).min(1).max(L.collectionFields),
  seed: z.array(z.record(SlotNameSchema, ScalarSlotSchema)).max(L.collectionSeedRows),
  sample: z.boolean().optional(),
});
export type Collection = z.infer<typeof CollectionSchema>;

export const DatasetColumnSchema = z.strictObject({
  id: SlotNameSchema,
  label: z.string().trim().min(1).max(80),
  type: z.enum(["text", "number", "date", "boolean"]),
});

export const DatasetSchema = z.strictObject({
  id: SlugSchema,
  name: z.string().trim().min(1).max(80),
  blobSha256: Sha256Schema,
  bytes: z.number().int().positive().max(L.datasetBytes),
  rows: z.number().int().nonnegative().max(L.datasetRows),
  columns: z.array(DatasetColumnSchema).min(1).max(L.datasetColumns),
});
export type Dataset = z.infer<typeof DatasetSchema>;

export const AI_FEATURE_KINDS = ["summarise", "classify", "draft", "extract"] as const;
export const AiFeatureKindSchema = z.enum(AI_FEATURE_KINDS);
export type AiFeatureKind = z.infer<typeof AiFeatureKindSchema>;

export const AI_INPUT_MAX_CHARS = 2_000;
export const AI_OUTPUT_MAX_TOKENS = 400;

const AiFeatureBase = {
  id: SlugSchema,
  label: z.string().trim().min(1).max(60),
  inputMaxChars: z.number().int().min(50).max(AI_INPUT_MAX_CHARS),
};

export const AiFeatureSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...AiFeatureBase,
    kind: z.literal("summarise"),
    length: z.enum(["sentence", "short", "bullets"]),
  }),
  z.strictObject({
    ...AiFeatureBase,
    kind: z.literal("classify"),
    labels: z.array(z.string().trim().min(1).max(40)).min(2).max(8),
  }),
  z.strictObject({
    ...AiFeatureBase,
    kind: z.literal("draft"),
    purpose: z.enum(["reply", "description", "message", "outline"]),
    tone: z.enum(TONES),
  }),
  z.strictObject({
    ...AiFeatureBase,
    kind: z.literal("extract"),
    fields: z.array(SlotNameSchema).min(1).max(8),
  }),
]);
export type AiFeature = z.infer<typeof AiFeatureSchema>;

export const ContextFactSchema = z.strictObject({
  text: z.string().trim().min(1).max(400),
  source: z.string().trim().min(1).max(160).optional(),
  trust: z.literal("untrusted").optional(),
});
export type ContextFact = z.infer<typeof ContextFactSchema>;

export const ProjectContextSchema = z.strictObject({
  words: z.string().trim().min(1).max(L.briefChars),
  audience: z.string().trim().max(200),
  purpose: z.string().trim().min(1).max(300),
  tone: z.enum(TONES),
  facts: z.array(ContextFactSchema).max(L.contentFacts),
});
export type ProjectContext = z.infer<typeof ProjectContextSchema>;

export const SITE_DESCRIPTION_CHARS = 300;

function clipText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

export function projectContext(input: {
  words: string;
  brief: Pick<ProductBrief, "audience" | "purpose" | "tone">;
  content?: ContentPack | undefined;
  facts?: readonly ContextFact[];
}): ProjectContext {
  const facts: ContextFact[] = [
    ...(input.content?.facts ?? []).map((fact) => ({
      text: clipText(fact.text, 400),
      ...(fact.sourceTitle === undefined ? {} : { source: clipText(fact.sourceTitle, 160) }),
    })),
    ...(input.facts ?? []),
  ].filter((fact) => fact.text !== "");
  return ProjectContextSchema.parse({
    words: clipText(input.words, L.briefChars) || input.brief.purpose,
    audience: clipText(input.brief.audience, 200),
    purpose: clipText(input.brief.purpose, 300),
    tone: input.brief.tone,
    facts: facts.slice(0, L.contentFacts),
  });
}

export const AssistantConfigSchema = z.strictObject({
  enabled: z.boolean(),
  greeting: z.string().trim().min(1).max(160).optional(),
});
export type AssistantConfig = z.infer<typeof AssistantConfigSchema>;

export const ProjectSpecSchema = z.strictObject({
  schemaVersion: z.literal(SPEC_SCHEMA_VERSION),
  projectId: z.uuid(),
  kitVersion: KitVersionSchema,
  name: z.string().trim().min(1).max(L.nameChars),
  archetype: ArchetypeSchema,
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  theme: DesignSpecSchema,
  pages: z.array(PageSchema).max(L.pages),
  collections: z.array(CollectionSchema).max(L.collections),
  datasets: z.array(DatasetSchema).max(L.datasets),
  assistant: AssistantConfigSchema,
  aiFeatures: z.array(AiFeatureSchema).max(L.aiFeatures),
  requirements: z.array(RequirementSchema).max(L.requirements),
  unsupported: z.array(UnsupportedRequestSchema).max(L.requirements),
  description: z.string().trim().max(SITE_DESCRIPTION_CHARS).optional(),
  context: ProjectContextSchema.optional(),
});
export type ProjectSpec = z.infer<typeof ProjectSpecSchema>;

export interface EmptySpecInput {
  projectId: string;
  kitVersion: string;
  name: string;
  themeId: string;
  archetype?: ProjectSpec["archetype"];
  language?: string;
}

export function emptySpec(input: EmptySpecInput): ProjectSpec {
  return ProjectSpecSchema.parse({
    schemaVersion: SPEC_SCHEMA_VERSION,
    projectId: input.projectId,
    kitVersion: input.kitVersion,
    name: input.name,
    archetype: input.archetype ?? "landing",
    language: input.language ?? "en",
    theme: { themeId: input.themeId },
    pages: [],
    collections: [],
    datasets: [],
    assistant: { enabled: false },
    aiFeatures: [],
    requirements: [],
    unsupported: [],
  });
}

export function blockCount(spec: ProjectSpec): number {
  return spec.pages.reduce((sum, page) => sum + page.blocks.length, 0);
}

export interface BlockRef {
  pageId: string;
  blockId: string;
}

export function findBlock(spec: ProjectSpec, ref: BlockRef): Block | undefined {
  return spec.pages
    .find((page) => page.id === ref.pageId)
    ?.blocks.find((block) => block.id === ref.blockId);
}

export interface FillCounts {
  total: number;
  model: number;
  default: number;
  user: number;
  sample: number;
}

export function fillCounts(spec: ProjectSpec): FillCounts {
  const counts: FillCounts = { total: 0, model: 0, default: 0, user: 0, sample: 0 };
  for (const page of spec.pages)
    for (const block of page.blocks) {
      counts.total += 1;
      counts[block.source] += 1;
      if (block.sample === true) counts.sample += 1;
    }
  return counts;
}

export const GENERATION_MODES = ["model", "mixed", "fallback", "user"] as const;
export const GenerationModeSchema = z.enum(GENERATION_MODES);
export type GenerationMode = z.infer<typeof GenerationModeSchema>;

export function generationMode(counts: FillCounts): GenerationMode {
  if (counts.total === 0 || counts.default === counts.total) return "fallback";
  if (counts.user === counts.total) return "user";
  return counts.default === 0 ? "model" : "mixed";
}
