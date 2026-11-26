import {
  BRIEF_FITS,
  FIELD_TYPES,
  REQUIREMENT_KINDS,
  STUDIO_LIMITS,
  TONES,
  UNSUPPORTED_FEATURES,
  modelSlotsSchema,
  type BlockDefinition,
  type Slots,
} from "@delegate/studio";
import { z } from "zod";

export const ANSWER_LIMITS = {
  pages: STUDIO_LIMITS.pages,
  blocks: STUDIO_LIMITS.createBlocks,
  collections: 2,
  fields: 6,
  options: 4,
  sampleRows: 3,
  editOps: STUDIO_LIMITS.opsPerChange,
  rewrites: STUDIO_LIMITS.opsPerChange,
} as const;

export const UNIT_CONTENT_CHARS = STUDIO_LIMITS.unitOutputTokens * 4;

const NewIdSchema = z
  .string()
  .max(24)
  .regex(/^[a-z][a-z0-9-]{0,23}$/);
const SlugSchema = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9-]{0,31}$/);
const TokenSchema = NewIdSchema;
const FieldIdSchema = z
  .string()
  .max(24)
  .regex(/^[a-z][a-zA-Z0-9]{0,23}$/);
const PageIndexSchema = z.number().int().min(0).max(STUDIO_LIMITS.pages);
const BlockIndexSchema = z.number().int().min(0).max(STUDIO_LIMITS.blocksPerPage);
const text = (max: number) => z.string().trim().min(1).max(max);

export const BriefAnswerSchema = z.strictObject({
  name: text(60),
  language: z
    .string()
    .max(6)
    .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
  audience: z.string().trim().max(100),
  purpose: text(160),
  tone: z.enum(TONES),
  fit: z.enum(BRIEF_FITS),
  requirements: z
    .array(z.strictObject({ kind: z.enum(REQUIREMENT_KINDS), text: text(72) }))
    .max(STUDIO_LIMITS.requirements),
  unsupported: z
    .array(
      z.strictObject({
        feature: z.enum(UNSUPPORTED_FEATURES),
        text: text(48),
        alternative: text(72),
      }),
    )
    .max(STUDIO_LIMITS.requirements),
});
export type BriefAnswer = z.infer<typeof BriefAnswerSchema>;

function enumOf(values: readonly string[]): z.ZodType<string> {
  const [first, ...rest] = values;
  return first === undefined ? z.never() : z.enum([first, ...rest]);
}

export function composeAnswerSchema(blockTypes: readonly string[]) {
  return z.strictObject({
    pages: z
      .array(z.strictObject({ id: NewIdSchema, title: text(40), nav: z.boolean() }))
      .min(1)
      .max(ANSWER_LIMITS.pages),
    blocks: z
      .array(
        z.strictObject({
          page: NewIdSchema,
          type: enumOf(blockTypes),
          variant: TokenSchema.optional(),
        }),
      )
      .min(1)
      .max(ANSWER_LIMITS.blocks),
  });
}
export type ComposeAnswer = z.infer<ReturnType<typeof composeAnswerSchema>>;

const SampleCellSchema = z.union([z.string().trim().max(32), z.number(), z.boolean()]);

export const CollectionsAnswerSchema = z.strictObject({
  collections: z
    .array(
      z.strictObject({
        id: NewIdSchema,
        name: text(40),
        fields: z
          .array(
            z.strictObject({
              id: FieldIdSchema,
              label: text(32),
              type: z.enum(FIELD_TYPES),
              options: z.array(text(16)).min(1).max(ANSWER_LIMITS.options).optional(),
              required: z.boolean().optional(),
            }),
          )
          .min(1)
          .max(ANSWER_LIMITS.fields),
        rows: z
          .array(z.array(SampleCellSchema).max(ANSWER_LIMITS.fields))
          .max(ANSWER_LIMITS.sampleRows),
      }),
    )
    .min(1)
    .max(ANSWER_LIMITS.collections),
});
export type CollectionsAnswer = z.infer<typeof CollectionsAnswerSchema>;

export function editAnswerSchema(blockTypes: readonly string[], themeIds: readonly string[]) {
  const op = z.discriminatedUnion("op", [
    z.strictObject({
      op: z.literal("add_page"),
      id: NewIdSchema,
      title: text(40),
      nav: z.boolean(),
      index: PageIndexSchema.optional(),
    }),
    z.strictObject({
      op: z.literal("update_page"),
      page: SlugSchema,
      title: text(40).optional(),
      nav: z.boolean().optional(),
    }),
    z.strictObject({ op: z.literal("remove_page"), page: SlugSchema }),
    z.strictObject({ op: z.literal("move_page"), page: SlugSchema, index: PageIndexSchema }),
    z.strictObject({
      op: z.literal("add_block"),
      page: SlugSchema,
      type: enumOf(blockTypes),
      variant: TokenSchema.optional(),
      index: BlockIndexSchema.optional(),
    }),
    z.strictObject({ op: z.literal("remove_block"), page: SlugSchema, block: SlugSchema }),
    z.strictObject({
      op: z.literal("move_block"),
      page: SlugSchema,
      block: SlugSchema,
      toPage: SlugSchema.optional(),
      index: BlockIndexSchema,
    }),
    z.strictObject({
      op: z.literal("set_variant"),
      page: SlugSchema,
      block: SlugSchema,
      variant: TokenSchema,
    }),
    z.strictObject({
      op: z.literal("set_theme"),
      theme: enumOf(themeIds),
      accent: TokenSchema.optional(),
    }),
    z.strictObject({ op: z.literal("set_name"), name: text(60) }),
    z.strictObject({
      op: z.literal("set_assistant"),
      enabled: z.boolean(),
      greeting: text(80).optional(),
    }),
  ]);
  return z.strictObject({
    ops: z.array(op).max(ANSWER_LIMITS.editOps),
    rewrite: z
      .array(z.strictObject({ page: SlugSchema, block: SlugSchema }))
      .max(ANSWER_LIMITS.rewrites),
  });
}
export type EditAnswer = z.infer<ReturnType<typeof editAnswerSchema>>;
export type EditOp = EditAnswer["ops"][number];

export function contentChars(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (typeof value === "number" || typeof value === "boolean") return String(value).length;
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + contentChars(item), 0);
  if (value !== null && typeof value === "object")
    return Object.entries(value).reduce(
      (sum, [key, item]) => sum + key.length + contentChars(item),
      0,
    );
  return 0;
}

export function fillAnswerSchema(definition: BlockDefinition): z.ZodType<Slots> {
  return modelSlotsSchema(definition).refine(
    (slots) => contentChars(slots) <= UNIT_CONTENT_CHARS,
    `The answer holds more than one unit may: keep it under ${String(UNIT_CONTENT_CHARS)} characters of text`,
  );
}
