import { WebhookEventTypeSchema } from "@delegate/sdk/contract";
import { z } from "zod";

export const WebhookEndpointSchema = z.object({
  id: z.string(),
  url: z.string(),
  host: z.string(),
  description: z.string(),
  events: z.array(WebhookEventTypeSchema),
  createdAt: z.string(),
  secretRotatedAt: z.string().nullable(),
});

export const WebhookDeliverySchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  runId: z.string().nullable(),
  eventType: z.string(),
  status: z.enum(["pending", "delivered", "failed"]),
  attempts: z.number(),
  lastStatusCode: z.number().nullable(),
  lastError: z.string().nullable(),
  lastResponseExcerpt: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdAt: z.string(),
});

export const WebhooksOverviewSchema = z.object({
  endpoints: z.array(WebhookEndpointSchema),
  deliveries: z.array(WebhookDeliverySchema),
  encryptionConfigured: z.boolean(),
  maxEndpoints: z.number(),
  maxAttempts: z.number(),
  eventTypes: z.array(z.object({ type: WebhookEventTypeSchema, meaning: z.string() })),
});

export const EndpointWithSecretSchema = z.object({
  endpoint: WebhookEndpointSchema,
  secret: z.string().min(1),
});

export const TestDeliverySchema = z.object({ delivery: WebhookDeliverySchema });
