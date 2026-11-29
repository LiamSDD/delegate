import { z } from "zod";

import { SlugSchema, Sha256Schema } from "./ids";
import { AiGatewayResponseSchema } from "./ai";
import { BrowserProbeSchema } from "./checks";
import { AI_INPUT_MAX_CHARS, PagePathSchema } from "./spec";

export const BRIDGE_CHANNEL = "delegate-studio" as const;
export const BRIDGE_VERSION = 1 as const;
export const BRIDGE_STORAGE_VALUE_MAX_CHARS = 65_536;
export const BRIDGE_STORAGE_KEYS_MAX = 32;

export const FRAME_ERROR_KINDS = [
  "runtime",
  "rejection",
  "console",
  "resource",
  "blocked",
] as const;
export type FrameErrorKind = (typeof FRAME_ERROR_KINDS)[number];

const envelope = { channel: z.literal(BRIDGE_CHANNEL), v: z.literal(BRIDGE_VERSION) };
const requestId = z.string().regex(/^[a-z0-9]{6,24}$/);
const storageKey = z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/);

export const FrameMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...envelope,
    type: z.literal("ready"),
    outputHash: Sha256Schema,
    path: PagePathSchema,
  }),
  z.strictObject({ ...envelope, type: z.literal("navigated"), path: PagePathSchema }),
  z.strictObject({
    ...envelope,
    type: z.literal("selected"),
    pageId: SlugSchema,
    blockId: SlugSchema,
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("error"),
    message: z.string().max(300),
    line: z.number().int().nonnegative().optional(),
    kind: z.enum(FRAME_ERROR_KINDS).optional(),
    source: z.string().max(200).optional(),
    blockId: SlugSchema.optional(),
  }),
  z.strictObject({ ...envelope, type: z.literal("probe"), probe: BrowserProbeSchema }),
  z.strictObject({ ...envelope, type: z.literal("storage.get"), requestId, key: storageKey }),
  z.strictObject({
    ...envelope,
    type: z.literal("storage.set"),
    requestId,
    key: storageKey,
    value: z.string().max(BRIDGE_STORAGE_VALUE_MAX_CHARS),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("ai.request"),
    requestId,
    featureId: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    input: z.string().min(1).max(AI_INPUT_MAX_CHARS),
  }),
  z.strictObject({ ...envelope, type: z.literal("link.open"), href: z.string().min(1).max(500) }),
  z.strictObject({
    ...envelope,
    type: z.literal("form.submitted"),
    blockId: SlugSchema,
    fields: z.array(z.string().max(40)).max(24),
  }),
]);
export type FrameMessage = z.infer<typeof FrameMessageSchema>;

export const HOST_MODES = ["preview", "hosted"] as const;

export const HostMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...envelope,
    type: z.literal("init"),
    mode: z.enum(HOST_MODES),
    selectable: z.boolean(),
  }),
  z.strictObject({ ...envelope, type: z.literal("select.mode"), enabled: z.boolean() }),
  z.strictObject({
    ...envelope,
    type: z.literal("highlight"),
    pageId: SlugSchema,
    blockId: SlugSchema.nullable(),
  }),
  z.strictObject({ ...envelope, type: z.literal("navigate"), path: PagePathSchema }),
  z.strictObject({
    ...envelope,
    type: z.literal("storage.result"),
    requestId,
    ok: z.boolean(),
    value: z.string().max(BRIDGE_STORAGE_VALUE_MAX_CHARS).nullable(),
  }),
  z.strictObject({
    ...envelope,
    type: z.literal("ai.result"),
    requestId,
    response: AiGatewayResponseSchema,
  }),
]);
export type HostMessage = z.infer<typeof HostMessageSchema>;

export function parseFrameMessage(data: unknown): FrameMessage | null {
  const parsed = FrameMessageSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export function parseHostMessage(data: unknown): HostMessage | null {
  const parsed = HostMessageSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export interface BridgeSource {
  source: unknown;
  origin: string;
  data: unknown;
}

export function acceptFrameMessage(event: BridgeSource, frameWindow: unknown): FrameMessage | null {
  if (frameWindow === null || frameWindow === undefined) return null;
  if (event.source !== frameWindow || event.origin !== "null") return null;
  return parseFrameMessage(event.data);
}

export function storageNamespace(scope: { projectId: string } | { slug: string }): string {
  return "projectId" in scope ? `studio:p:${scope.projectId}:` : `studio:s:${scope.slug}:`;
}
