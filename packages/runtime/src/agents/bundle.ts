import { z } from "zod";

import { EffortLevelSchema } from "../providers/catalog";
import { type AgentModelChoice, type AgentSpec } from "./spec";

export const AGENT_BUNDLE_FORMAT = "delegate.agent-bundle";
export const AGENT_BUNDLE_SCHEMA_VERSION = 1;

export const AGENT_BUNDLE_LIMITS = {
  bytes: 8 * 1024 * 1024,
  knowledge: 50,
  knowledgeTextChars: 400_000,
  sections: 16,
} as const;

export const AGENT_BUNDLE_SECTION_NAME = /^[a-z][a-z0-9-]{0,31}$/;

export const ExportedModelSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("free") }),
  z.strictObject({
    kind: z.literal("own"),
    providerId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
    model: z.string().trim().min(1).max(200),
    effort: EffortLevelSchema.optional(),
  }),
]);
export type ExportedModel = z.infer<typeof ExportedModelSchema>;

export const AGENT_KNOWLEDGE_KINDS = ["file", "url", "text"] as const;
export const AgentKnowledgeKindSchema = z.enum(AGENT_KNOWLEDGE_KINDS);
export type AgentKnowledgeKind = z.infer<typeof AgentKnowledgeKindSchema>;

export const BundleKnowledgeSchema = z.strictObject({
  kind: AgentKnowledgeKindSchema,
  title: z.string().trim().min(1).max(200),
  mediaType: z.string().max(120).nullable(),
  sourceUrl: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .nullable(),
  bytes: z.number().int().nonnegative(),
  text: z.string().min(1).max(AGENT_BUNDLE_LIMITS.knowledgeTextChars),
});
export type BundleKnowledge = z.infer<typeof BundleKnowledgeSchema>;

export const AgentBundleSchema = z.strictObject({
  format: z.literal(AGENT_BUNDLE_FORMAT),
  schemaVersion: z.literal(AGENT_BUNDLE_SCHEMA_VERSION),
  exportedAt: z.iso.datetime({ offset: true }),
  agent: z.strictObject({
    spec: z.record(z.string(), z.unknown()),
    model: ExportedModelSchema.optional(),
  }),
  knowledge: z.array(BundleKnowledgeSchema).max(AGENT_BUNDLE_LIMITS.knowledge),
  sections: z
    .record(z.string().regex(AGENT_BUNDLE_SECTION_NAME), z.unknown())
    .refine(
      (sections) => Object.keys(sections).length <= AGENT_BUNDLE_LIMITS.sections,
      "Too many sections.",
    ),
});
export type AgentBundle = z.infer<typeof AgentBundleSchema>;

export function exportedModel(choice: AgentModelChoice | undefined): ExportedModel | undefined {
  if (choice === undefined) return undefined;
  if (choice.kind === "free") return { kind: "free" };
  return {
    kind: "own",
    providerId: choice.providerId,
    model: choice.model,
    ...(choice.effort === undefined ? {} : { effort: choice.effort }),
  };
}

export function portableSpec(spec: AgentSpec): Record<string, unknown> {
  const { model: _model, ...rest } = spec;
  return rest;
}

export interface ImportCredential {
  id: string;
  providerId: string;
  usable: boolean;
}

export function importedModel(
  exported: ExportedModel | undefined,
  credentials: readonly ImportCredential[],
): AgentModelChoice {
  if (exported === undefined || exported.kind === "free") return { kind: "free" };
  const credential = credentials.find(
    (candidate) => candidate.providerId === exported.providerId && candidate.usable,
  );
  if (credential === undefined) return { kind: "free" };
  return {
    kind: "own",
    credentialId: credential.id,
    providerId: exported.providerId,
    model: exported.model,
    ...(exported.effort === undefined ? {} : { effort: exported.effort }),
  };
}
