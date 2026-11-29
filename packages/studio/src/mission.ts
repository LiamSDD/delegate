import { z } from "zod";

import { StudioAttachmentsSchema } from "./attachments";
import { StudioGuidanceSchema, StudioPlanSchema } from "./guidance";
import { ArchetypeSchema, SlugSchema, StudioStepIdSchema } from "./ids";
import { STUDIO_LIMITS } from "./limits";
import { SpecOpSchema } from "./ops";
import { ContentPackSchema, DatasetSchema, FillSourceSchema, ProductBriefSchema } from "./spec";

const BlockTargetSchema = z.strictObject({ pageId: SlugSchema, blockId: SlugSchema.optional() });
export type BlockTarget = z.infer<typeof BlockTargetSchema>;

export const CHANGE_KIND_ERROR =
  "A change is exactly one of: a request in words, a list of direct edits, or a version to restore";

export const ATTACHMENTS_NEED_REQUEST = "Files can be attached only to a change asked for in words";

export function exactlyOneChange(change: {
  request?: string | undefined;
  ops?: readonly unknown[] | undefined;
  restoreVersionId?: string | undefined;
}): boolean {
  const given = [change.request, change.ops, change.restoreVersionId];
  return given.filter((part) => part !== undefined).length === 1;
}

export const StudioCreateInputSchema = z.strictObject({
  mode: z.literal("create"),
  projectId: z.uuid(),
  scaffoldVersionId: z.uuid(),
  brief: z.string().trim().min(3).max(STUDIO_LIMITS.briefChars),
  archetype: ArchetypeSchema.optional(),
  content: ContentPackSchema.optional(),
  datasets: z.array(DatasetSchema).max(STUDIO_LIMITS.datasets).optional(),
  attachments: StudioAttachmentsSchema.optional(),
  guidance: StudioGuidanceSchema.optional(),
  plan: StudioPlanSchema.optional(),
});
export type StudioCreateInput = z.infer<typeof StudioCreateInputSchema>;

export const ChangeRequestSchema = z
  .strictObject({
    mode: z.literal("change"),
    projectId: z.uuid(),
    parentVersionId: z.uuid(),
    request: z.string().trim().min(1).max(STUDIO_LIMITS.changeRequestChars).optional(),
    ops: z.array(SpecOpSchema).min(1).max(STUDIO_LIMITS.directEditOps).optional(),
    restoreVersionId: z.uuid().optional(),
    target: BlockTargetSchema.optional(),
    attachments: StudioAttachmentsSchema.optional(),
    guidance: StudioGuidanceSchema.optional(),
    plan: StudioPlanSchema.optional(),
  })
  .refine(exactlyOneChange, { error: CHANGE_KIND_ERROR })
  .refine((change) => change.attachments === undefined || change.request !== undefined, {
    error: ATTACHMENTS_NEED_REQUEST,
  });
export type ChangeRequest = z.infer<typeof ChangeRequestSchema>;

export const StudioBranchInputSchema = z.strictObject({
  mode: z.literal("branch"),
  projectId: z.uuid(),
  sourceProjectId: z.uuid(),
  sourceVersionId: z.uuid(),
});
export type StudioBranchInput = z.infer<typeof StudioBranchInputSchema>;

export const StudioInputSchema = z.union([
  StudioCreateInputSchema,
  ChangeRequestSchema,
  StudioBranchInputSchema,
]);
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
  mode: z.enum(["create", "change", "branch"]),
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
