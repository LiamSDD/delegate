import { z } from "zod";

import { buildBatchTarget } from "./build-batch";
import { byokTarget } from "./byok";
import { interopTarget } from "./interop";
import { modelHealthTarget } from "./model-health";
import { studioBuildTarget } from "./studio-build";
import { studioCodeTarget } from "./studio-code";
import { studioCompileTarget } from "./studio-compile";
import { studioContractTarget } from "./studio-contract";
import { studioEmbedTarget } from "./studio-embed";
import { studioFullstackTarget } from "./studio-fullstack";
import { studioGatewayTarget } from "./studio-gateway";
import { studioPreviewTarget } from "./studio-preview";
import { studioPublicTarget } from "./studio-public";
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
  studioCodeTarget,
  studioFullstackTarget,
  studioPublicTarget,
  studioEmbedTarget,
  byokTarget,
  modelHealthTarget,
  interopTarget,
  buildBatchTarget,
];

export const EXTENSION_CASE_PREFIXES: Readonly<Record<string, string>> = {
  "studio-contract": "sk",
  "studio-compile": "sc",
  "studio-build": "sb",
  "studio-preview": "sv",
  "studio-publish": "sp",
  "studio-ship": "sh",
  "studio-gateway": "sg",
  "studio-code": "sx",
  "studio-fullstack": "sf",
  "studio-public": "su",
  "studio-embed": "em",
  byok: "bk",
  "model-health": "mh",
  interop: "ix",
  "build-batch": "bb",
};

export const FOUNDATION_TARGET = "studio-contract";

export const WORKSTREAM_CASE_PREFIXES: readonly string[] = Object.entries(EXTENSION_CASE_PREFIXES)
  .filter(([target]) => target !== FOUNDATION_TARGET)
  .map(([, prefix]) => prefix);

export function isWorkstreamCaseId(id: string): boolean {
  return WORKSTREAM_CASE_PREFIXES.includes(id.slice(0, 2));
}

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
  const prefix = EXTENSION_CASE_PREFIXES[module.target];
  if (prefix === undefined || !envelope.data.id.startsWith(`${prefix}-`))
    return {
      error: `cases of ${module.target} have ids that start with ${prefix ?? "a reserved prefix"}-`,
    };
  if (!module.categories.includes(envelope.data.category))
    return { error: `target ${module.target} has no category ${envelope.data.category}` };
  const payload = module.payload.safeParse(envelope.data.payload);
  if (!payload.success) return { error: payload.error.message };
  return { ...envelope.data, payload: payload.data, extension: true };
}
