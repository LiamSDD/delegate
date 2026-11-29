import { agentToolCapabilities, type Capability } from "@delegate/policy";
import { z } from "zod";

import { ChildMissionIdSchema, ModelRoleSchema } from "../events";
import { EffortLevelSchema } from "../providers/catalog";

export const AGENT_SPEC_LIMITS = {
  instructionsChars: 8000,
  tools: 24,
  knowledge: 6,
  triggers: 4,
  evals: 20,
  nameChars: 64,
  identityChars: 8000,
  knowledgePromptChars: 2000,
  workDomainChars: 200,
  workScopeChars: 2000,
  responsibilities: 12,
  responsibilityChars: 200,
  memoryRetentionDays: 90,
} as const;

export const AGENT_SPEC_VERSION = 2;

export const AGENT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
const CONNECTOR_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const REMOTE_TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const SCHEDULE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const IANA_ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

export function isIanaTimeZone(value: string): boolean {
  if (!IANA_ZONE.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const AgentToolRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("connector"),
    connectorId: z.uuid(),
    name: z.string().regex(CONNECTOR_NAME),
    tools: z
      .array(z.string().regex(REMOTE_TOOL_NAME))
      .min(1)
      .max(32)
      .refine((tools) => new Set(tools).size === tools.length, "List each tool once."),
  }),
  z.strictObject({ kind: z.literal("mission"), missionId: ChildMissionIdSchema }),
  z.strictObject({ kind: z.literal("web-fetch") }),
]);
export type AgentToolRef = z.infer<typeof AgentToolRefSchema>;

export const KnowledgeSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("site"),
    url: z.url({ protocol: /^https$/ }).max(2048),
  }),
  z.strictObject({ kind: z.literal("assistant"), assistantId: z.uuid() }),
  z.strictObject({
    kind: z.literal("text"),
    title: z.string().trim().min(1).max(120),
    body: z.string().min(1).max(20_000),
  }),
]);
export type KnowledgeSource = z.infer<typeof KnowledgeSourceSchema>;

export const AgentTriggerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("manual") }),
  z.strictObject({
    kind: z.literal("schedule"),
    time: z.string().regex(SCHEDULE_TIME, "Use a 24-hour time such as 08:30."),
    timezone: z.string().max(64).refine(isIanaTimeZone, "Use a time zone such as Europe/Paris."),
  }),
  z.strictObject({ kind: z.literal("webhook") }),
  z.strictObject({ kind: z.literal("a2a") }),
]);
export type AgentTrigger = z.infer<typeof AgentTriggerSchema>;

const evalPhrase = z.string().min(1).max(200);

export const AgentEvalCaseSchema = z.strictObject({
  input: z.string().min(1).max(2000),
  mustInclude: z.array(evalPhrase).max(10),
  mustNotInclude: z.array(evalPhrase).max(10),
});
export type AgentEvalCase = z.infer<typeof AgentEvalCaseSchema>;

export const AGENT_SIDE_EFFECT_MODES = ["ask", "deny"] as const;

const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export const AgentModelChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("free") }),
  z.strictObject({
    kind: z.literal("own"),
    credentialId: z.uuid(),
    providerId: z.string().regex(PROVIDER_ID),
    model: z.string().trim().min(1).max(200),
    effort: EffortLevelSchema.optional(),
  }),
]);
export type AgentModelChoice = z.infer<typeof AgentModelChoiceSchema>;

export const AgentWorkFieldSchema = z.strictObject({
  domain: z.string().trim().min(1).max(AGENT_SPEC_LIMITS.workDomainChars),
  scope: z.string().trim().max(AGENT_SPEC_LIMITS.workScopeChars),
  responsibilities: z
    .array(z.string().trim().min(1).max(AGENT_SPEC_LIMITS.responsibilityChars))
    .max(AGENT_SPEC_LIMITS.responsibilities),
});
export type AgentWorkField = z.infer<typeof AgentWorkFieldSchema>;

export const AgentMemorySettingsSchema = z.strictObject({
  enabled: z.boolean(),
  perVisitor: z.boolean(),
  global: z.boolean(),
  retentionDays: z.number().int().min(1).max(AGENT_SPEC_LIMITS.memoryRetentionDays),
});
export type AgentMemorySettings = z.infer<typeof AgentMemorySettingsSchema>;

export const AgentShareSettingsSchema = z.strictObject({ public: z.boolean() });
export type AgentShareSettings = z.infer<typeof AgentShareSettingsSchema>;

function toolKey(tool: AgentToolRef): string {
  if (tool.kind === "connector") return `connector:${tool.connectorId}`;
  if (tool.kind === "mission") return `mission:${tool.missionId}`;
  return tool.kind;
}

export const AgentSpecSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(AGENT_SPEC_LIMITS.nameChars),
    slug: z.string().regex(AGENT_SLUG_PATTERN, "Use lowercase letters, digits and hyphens."),
    description: z.string().max(1024).default(""),
    instructions: z.string().trim().min(1).max(AGENT_SPEC_LIMITS.instructionsChars),
    roles: z.strictObject({ main: ModelRoleSchema }),
    tools: z.array(AgentToolRefSchema).max(AGENT_SPEC_LIMITS.tools),
    knowledge: z.array(KnowledgeSourceSchema).max(AGENT_SPEC_LIMITS.knowledge),
    triggers: z.array(AgentTriggerSchema).max(AGENT_SPEC_LIMITS.triggers),
    evals: z.array(AgentEvalCaseSchema).max(AGENT_SPEC_LIMITS.evals),
    approvals: z.strictObject({ sideEffects: z.enum(AGENT_SIDE_EFFECT_MODES) }),
    identityPrompt: z.string().trim().max(AGENT_SPEC_LIMITS.identityChars).optional(),
    workField: AgentWorkFieldSchema.optional(),
    knowledgePrompt: z.string().trim().max(AGENT_SPEC_LIMITS.knowledgePromptChars).optional(),
    memory: AgentMemorySettingsSchema.optional(),
    model: AgentModelChoiceSchema.optional(),
    share: AgentShareSettingsSchema.optional(),
    version: z.union([z.literal(1), z.literal(AGENT_SPEC_VERSION)]).default(1),
  })
  .superRefine((spec, context) => {
    const seen = new Set<string>();
    spec.tools.forEach((tool, index) => {
      const key = toolKey(tool);
      if (seen.has(key))
        context.addIssue({
          code: "custom",
          path: ["tools", index],
          message: "This tool source is already on the agent.",
        });
      seen.add(key);
    });
  });
export type AgentSpec = z.infer<typeof AgentSpecSchema>;

export function isSharedPublicly(spec: AgentSpec): boolean {
  return spec.share?.public === true;
}

export function memoryEnabled(spec: AgentSpec): boolean {
  return spec.memory?.enabled === true && (spec.memory.perVisitor || spec.memory.global);
}

export function agentKnowledgeCollection(agentId: string): string {
  return `agent:${agentId}`;
}

export function agentCapabilities(spec: AgentSpec): Capability[] {
  return agentToolCapabilities(spec.tools);
}
