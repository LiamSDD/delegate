import { EffortLevelSchema } from "@delegate/runtime/catalog";
import { z } from "zod";

export { errorText, NoContent, sendJson as send } from "@/lib/client-request";

export const inputClass = "field";
export const primaryButton = "btn btn-primary";
export const quietButton = "btn btn-secondary btn-sm";

export const toneClass = {
  ok: "border-success/30 bg-success-soft text-success",
  warn: "border-warning/30 bg-warning-soft text-warning",
  error: "border-danger/30 bg-danger-soft text-danger",
} as const;

export const CheckSchema = z.object({
  status: z.enum(["valid", "invalid", "no_credit", "needs_field", "unreachable"]),
  message: z.string(),
  models: z.array(z.string()),
});

export const CredentialRowSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  label: z.string(),
  keyTail: z.string(),
  expiresAt: z.string().nullable(),
  lastStatus: CheckSchema.shape.status.nullable(),
});

const RoleEntrySchema = z.object({
  credentialId: z.string(),
  model: z.string(),
  effort: EffortLevelSchema.nullable(),
  contextWindow: z.number().nullable(),
  supportsTools: z.boolean(),
});

export const ModelsListSchema = z.object({
  credentials: z.array(CredentialRowSchema),
  roles: z.object({
    planner: z.array(RoleEntrySchema),
    worker: z.array(RoleEntrySchema),
    fast: z.array(RoleEntrySchema),
  }),
});

export const SavedCredentialSchema = z.object({
  summary: z.object({ id: z.string(), keyTail: z.string(), label: z.string() }),
  check: CheckSchema,
});

export const CheckReplySchema = z.object({ check: CheckSchema });
