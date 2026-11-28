import { z } from "zod";

import { SlugSchema } from "./ids";
import { type Collection, SlotNameSchema } from "./spec";

export const AppValueSchema = z.union([z.string().max(2_000), z.number(), z.boolean(), z.null()]);
export type AppValue = z.infer<typeof AppValueSchema>;

const RowIdSchema = z.string().min(1).max(40);

export const AppRowSchema = z.strictObject({
  id: RowIdSchema,
  values: z.record(SlotNameSchema, AppValueSchema),
});
export type AppRow = z.infer<typeof AppRowSchema>;

export type AppState = Readonly<Record<string, readonly AppRow[]>>;

export const AppActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("add"),
    collectionId: SlugSchema,
    rowId: RowIdSchema,
    values: z.record(SlotNameSchema, AppValueSchema),
  }),
  z.strictObject({
    type: z.literal("update"),
    collectionId: SlugSchema,
    rowId: RowIdSchema,
    values: z.record(SlotNameSchema, AppValueSchema),
  }),
  z.strictObject({ type: z.literal("remove"), collectionId: SlugSchema, rowId: RowIdSchema }),
]);
export type AppAction = z.infer<typeof AppActionSchema>;

export const APP_SCENARIO_STEPS = ["add_row", "update_first_row", "remove_first_row"] as const;
export const APP_SCENARIO_EXPECTATIONS = [
  "row_count_plus_one",
  "row_count_minus_one",
  "row_count_same",
  "computed_fields_defined",
  "required_fields_kept",
] as const;

export const AppScenarioSchema = z.strictObject({
  id: SlugSchema,
  title: z.string().trim().min(1).max(80),
  when: z.array(z.enum(APP_SCENARIO_STEPS)).min(1).max(6),
  then: z.array(z.enum(APP_SCENARIO_EXPECTATIONS)).min(1).max(4),
});
export type AppScenario = z.infer<typeof AppScenarioSchema>;

export const APP_EVALUATION_FAILURES = ["syntax", "reference", "type", "budget"] as const;

export type AppEvaluation =
  { ok: true; value: AppValue } | { ok: false; reason: (typeof APP_EVALUATION_FAILURES)[number] };

export interface AppRuntime {
  readonly stepBudget: number;
  initial(collections: readonly Collection[]): AppState;
  reduce(state: AppState, action: AppAction, collections: readonly Collection[]): AppState;
  evaluate(expression: string, row: AppRow, rows: readonly AppRow[]): AppEvaluation;
}
