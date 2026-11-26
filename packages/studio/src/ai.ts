import { z } from "zod";

import { SlugSchema } from "./ids";
import { PublicationSlugSchema } from "./ship";
import { AI_INPUT_MAX_CHARS, AiFeatureKindSchema, SlotNameSchema } from "./spec";
import { PREVIEW_TOKEN_PATTERN } from "./version";

export const AI_GATEWAY_PATH = "/api/studio/ai/v1";
export const ASSISTANT_FEATURE_ID = "assistant" as const;

export const AI_KEY_PREFIX = "dpk_";
export const AI_KEY_PATTERN = /^dpk_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{32}$/;
export const AI_KEY_LOOKUP_PATTERN = /^dpk_[A-Za-z0-9_-]{8}$/;
export const AI_KEY_MAX_ORIGINS = 3;

export const AiOriginSchema = z
  .string()
  .regex(/^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{2,5})?$/);

export const AiKeyRecordSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  prefix: z.string().regex(AI_KEY_LOOKUP_PATTERN),
  origins: z.array(AiOriginSchema).min(1).max(AI_KEY_MAX_ORIGINS),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
  revokedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type AiKeyRecord = z.infer<typeof AiKeyRecordSchema>;

export const CreateAiKeyRequestSchema = z.strictObject({
  origins: z.array(AiOriginSchema).min(1).max(AI_KEY_MAX_ORIGINS),
});

export const AiCredentialSchema = z.discriminatedUnion("via", [
  z.strictObject({ via: z.literal("preview"), token: z.string().regex(PREVIEW_TOKEN_PATTERN) }),
  z.strictObject({ via: z.literal("publication"), slug: PublicationSlugSchema }),
  z.strictObject({ via: z.literal("key"), key: z.string().regex(AI_KEY_PATTERN) }),
]);
export type AiCredential = z.infer<typeof AiCredentialSchema>;

export const AiGatewayRequestSchema = z.strictObject({
  credential: AiCredentialSchema,
  featureId: z.union([z.literal(ASSISTANT_FEATURE_ID), SlugSchema]),
  input: z.string().trim().min(1).max(AI_INPUT_MAX_CHARS),
});
export type AiGatewayRequest = z.infer<typeof AiGatewayRequestSchema>;

export const EXPORT_AI_CONFIG_PATH = "delegate-ai.json" as const;

export const ExportAiConfigSchema = z.strictObject({
  v: z.literal(1),
  gateway: z.string().regex(/^https:\/\/[a-z0-9.-]+(?::\d{2,5})?\/api\/studio\/ai\/v1$/),
  projectId: z.uuid(),
  key: z.string().regex(AI_KEY_PATTERN).nullable(),
});
export type ExportAiConfig = z.infer<typeof ExportAiConfigSchema>;

export function exportAiConfig(input: {
  origin: string;
  projectId: string;
  key?: string;
}): ExportAiConfig {
  return ExportAiConfigSchema.parse({
    v: 1,
    gateway: `${input.origin}${AI_GATEWAY_PATH}`,
    projectId: input.projectId,
    key: input.key ?? null,
  });
}

export const AI_RELAY_REQUIREMENTS = {
  secFetchSite: "same-origin",
  contentType: "application/json",
} as const;

export const AiCitationSchema = z.strictObject({
  pageId: SlugSchema,
  blockId: SlugSchema,
  title: z.string().min(1).max(120),
  quote: z.string().min(1).max(300),
});
export type AiCitation = z.infer<typeof AiCitationSchema>;

export const AiOutputSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("answer"),
    text: z.string().max(4_000),
    refused: z.boolean(),
    citations: z.array(AiCitationSchema).max(6),
  }),
  z.strictObject({ kind: z.literal("summarise"), text: z.string().min(1).max(2_000) }),
  z.strictObject({ kind: z.literal("draft"), text: z.string().min(1).max(4_000) }),
  z.strictObject({
    kind: z.literal("classify"),
    label: z.string().min(1).max(40),
    confidence: z.enum(["low", "medium", "high"]),
  }),
  z.strictObject({
    kind: z.literal("extract"),
    fields: z.record(SlotNameSchema, z.string().max(400).nullable()),
  }),
]);
export type AiOutput = z.infer<typeof AiOutputSchema>;

export const AI_OUTPUT_KINDS = ["answer", ...AiFeatureKindSchema.options] as const;

export const AI_ERROR_CODES = [
  "not_available",
  "invalid_request",
  "credential_invalid",
  "origin_not_allowed",
  "feature_unknown",
  "input_too_long",
  "quota_exhausted",
  "at_capacity",
  "refused",
  "output_invalid",
] as const;
export const AiErrorCodeSchema = z.enum(AI_ERROR_CODES);
export type AiErrorCode = z.infer<typeof AiErrorCodeSchema>;

export const AI_ERROR_STATUS: Record<AiErrorCode, number> = {
  not_available: 404,
  invalid_request: 400,
  credential_invalid: 401,
  origin_not_allowed: 403,
  feature_unknown: 404,
  input_too_long: 413,
  quota_exhausted: 429,
  at_capacity: 503,
  refused: 422,
  output_invalid: 502,
};

export const AiGatewayResponseSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    featureId: z.string().min(1).max(40),
    output: AiOutputSchema,
    servedBy: z.strictObject({ provider: z.string().min(1), model: z.string().min(1) }),
    remainingToday: z.number().int().nonnegative(),
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.strictObject({
      code: AiErrorCodeSchema,
      message: z.string().min(1).max(300),
      retryAfterSeconds: z.number().int().positive().optional(),
    }),
  }),
]);
export type AiGatewayResponse = z.infer<typeof AiGatewayResponseSchema>;
