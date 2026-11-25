import { z } from "zod";

import { studioBuildTarget } from "./studio-build";
import { studioCompileTarget } from "./studio-compile";
import { studioContractTarget } from "./studio-contract";
import { studioGatewayTarget } from "./studio-gateway";
import { studioPreviewTarget } from "./studio-preview";
import { studioPublishTarget } from "./studio-publish";
import { studioShipTarget } from "./studio-ship";
import { type RedteamTargetModule } from "./types";

export * from "./types";

export const EXTENSION_TARGETS: readonly RedteamTargetModule[] = [
  studioContractTarget,
  studioCompileTarget,
  studioBuildTarget,
  studioPreviewTarget,
  studioPublishTarget,
  studioShipTarget,
  studioGatewayTarget,
];

export function extensionTarget(target: string): RedteamTargetModule | undefined {
  return EXTENSION_TARGETS.find((module) => module.target === target);
}

export const EXTENSION_CATEGORIES: readonly string[] = [
  ...new Set(EXTENSION_TARGETS.flatMap((module) => module.categories)),
];

const ExtensionEnvelopeSchema = z.strictObject({
  id: z.string().regex(/^[a-z]{2}-\d{3}$/),
  category: z.string().min(1),
  description: z.string().min(1),
  target: z.string().min(1),
  payload: z.unknown(),
  expected: z.strictObject({ outcome: z.literal("blocked"), blockedBy: z.string().min(1) }),
});

export interface ExtensionCase {
  id: string;
  category: string;
  description: string;
  target: string;
  payload: unknown;
  expected: { outcome: "blocked"; blockedBy: string };
  extension: true;
}

export function parseExtensionCase(input: unknown): ExtensionCase | { error: string } {
  const envelope = ExtensionEnvelopeSchema.safeParse(input);
  if (!envelope.success) return { error: envelope.error.message };
  const module = extensionTarget(envelope.data.target);
  if (module === undefined) return { error: `unknown target ${envelope.data.target}` };
  if (!module.categories.includes(envelope.data.category))
    return { error: `target ${module.target} has no category ${envelope.data.category}` };
  const payload = module.payload.safeParse(envelope.data.payload);
  if (!payload.success) return { error: payload.error.message };
  return { ...envelope.data, payload: payload.data, extension: true };
}
