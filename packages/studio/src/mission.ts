import { z } from "zod";

import { ArchetypeSchema, SlugSchema, StudioStepIdSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";
import { SpecOpSchema } from "./ops";
import { ContentPackSchema, FillSourceSchema, ProductBriefSchema } from "./spec";

const BlockTargetSchema = z.strictObject({ pageId: SlugSchema, blockId: SlugSchema.optional() });
export type BlockTarget = z.infer<typeof BlockTargetSchema>;

export const StudioCreateInputSchema = z.strictObject({
  mode: z.literal("create"),
  projectId: z.uuid(),
  brief: z.string().trim().min(3).max(STUDIO_LIMITS.briefChars),
  archetype: ArchetypeSchema.optional(),
  content: ContentPackSchema.optional(),
});
export type StudioCreateInput = z.infer<typeof StudioCreateInputSchema>;

export const ChangeRequestSchema = z
  .strictObject({
    mode: z.literal("change"),
    projectId: z.uuid(),
    parentVersionId: z.uuid(),
    request: z.string().trim().min(1).max(STUDIO_LIMITS.changeRequestChars).optional(),
    ops: z.array(SpecOpSchema).min(1).max(STUDIO_LIMITS.directEditOps).optional(),
    target: BlockTargetSchema.optional(),
  })
  .refine((change) => (change.request === undefined) !== (change.ops === undefined), {
    error: "A change is either a request in words or a list of direct edits, not both",
  });
export type ChangeRequest = z.infer<typeof ChangeRequestSchema>;

export const StudioInputSchema = z.union([StudioCreateInputSchema, ChangeRequestSchema]);
export type StudioInput = z.infer<typeof StudioInputSchema>;

export const UNIT_KINDS = ["scaffold", "brief", "compose", "edit", "fill", "fix", "user"] as const;
export const UnitKindSchema = z.enum(UNIT_KINDS);
export type UnitKind = z.infer<typeof UnitKindSchema>;

export const UNIT_ROLES = ["planner", "worker", "fast", "code"] as const;

export const UNIT_ROUTING: Record<UnitKind, (typeof UNIT_ROLES)[number]> = {
  scaffold: "code",
  brief: "fast",
  compose: "planner",
  edit: "planner",
  fill: "worker",
  fix: "worker",
  user: "code",
};

export const UnitIdSchema = z.string().regex(/^u_[0-9a-f]{24}$/);

export const BuildUnitSchema = z.strictObject({
  unitId: UnitIdSchema,
  step: StudioStepIdSchema,
  kind: UnitKindSchema,
  target: BlockTargetSchema.optional(),
  role: z.enum(UNIT_ROLES),
  promptVersion: z.number().int().nonnegative(),
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type BuildUnit = z.infer<typeof BuildUnitSchema>;

export const BuildPlanSchema = z.strictObject({
  mode: z.enum(["create", "change"]),
  projectId: z.uuid(),
  parentVersionId: z.uuid().nullable(),
  units: z.array(BuildUnitSchema).max(120),
  budget: z.strictObject({
    modelCalls: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
  }),
});
export type BuildPlan = z.infer<typeof BuildPlanSchema>;

export const UNIT_FAILURE_CODES = [
  "no_json",
  "schema_invalid",
  "slot_invalid",
  "op_invalid",
  "truncated",
  "model_unavailable",
  "budget_exhausted",
  "deadline",
  "refused",
] as const;
export const UnitFailureCodeSchema = z.enum(UNIT_FAILURE_CODES);
export type UnitFailureCode = z.infer<typeof UnitFailureCodeSchema>;

export const UnitResultSchema = z.strictObject({
  unitId: UnitIdSchema,
  step: StudioStepIdSchema,
  kind: UnitKindSchema,
  target: BlockTargetSchema.optional(),
  source: FillSourceSchema,
  attempts: z.number().int().nonnegative().max(8),
  modelsTried: z.number().int().nonnegative().max(8),
  servedBy: z.strictObject({ provider: z.string().min(1), model: z.string().min(1) }).optional(),
  failures: z.array(UnitFailureCodeSchema).max(8),
  ops: z.array(SpecOpSchema).max(STUDIO_LIMITS.opsPerUnit),
  brief: ProductBriefSchema.optional(),
});
export type UnitResult = z.infer<typeof UnitResultSchema>;

export const MAX_ATTEMPTS_PER_MODEL = 2;
export const MAX_MODELS_PER_UNIT = 2;
