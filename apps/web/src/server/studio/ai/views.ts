import {
  AI_KEY_PATTERN,
  AiKeyRecordSchema,
  EXPORT_AI_CONFIG_PATH,
  ExportAiConfigSchema,
} from "@delegate/studio";
import { z } from "zod";

export const AI_KEYS_PER_PROJECT = 5;

const count = z.number().int().nonnegative();

export const AiUsageViewSchema = z.strictObject({
  guest: z.boolean(),
  today: z.strictObject({ used: count, limit: z.number().int().positive() }),
  resetsAt: z.iso.datetime({ offset: true }),
  perAddress: z.strictObject({
    minute: z.number().int().positive(),
    hour: z.number().int().positive(),
  }),
  shared: z.strictObject({
    minute: z.number().int().positive(),
    day: z.number().int().positive(),
    usedThisMinute: count,
  }),
  assistantInputMax: z.number().int().positive(),
});
export type AiUsageView = z.infer<typeof AiUsageViewSchema>;

export const AiKeysViewSchema = z.strictObject({
  keys: z.array(AiKeyRecordSchema).max(50),
  usage: AiUsageViewSchema,
  keyLimit: z.number().int().positive(),
  followsHead: z.string().min(1),
  checkedAt: z.iso.datetime({ offset: true }),
});
export type AiKeysView = z.infer<typeof AiKeysViewSchema>;

export const AiKeyCreatedSchema = z.strictObject({
  key: AiKeyRecordSchema,
  secret: z.string().regex(AI_KEY_PATTERN),
  config: ExportAiConfigSchema.nullable(),
  configPath: z.literal(EXPORT_AI_CONFIG_PATH),
  configNote: z.string().min(1).nullable(),
  followsHead: z.string().min(1),
});
export type AiKeyCreated = z.infer<typeof AiKeyCreatedSchema>;

export const RevokeAiKeyRequestSchema = z.strictObject({ keyId: z.uuid() });
