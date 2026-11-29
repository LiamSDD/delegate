import { z } from "zod";

export const MODEL_ROLES = ["planner", "worker", "fast"] as const;
export const ModelRoleSchema = z.enum(MODEL_ROLES);
export type ModelRole = z.infer<typeof ModelRoleSchema>;
