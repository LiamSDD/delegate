import { z } from "zod";

import { AgentSpecSchema, type AgentSpec } from "../../agents/spec";

export const AGENT_MESSAGE_MAX_CHARS = 8000;

export const AGENT_CHANNELS = ["chat", "embed", "api", "trigger"] as const;
export type AgentChannel = (typeof AGENT_CHANNELS)[number];

export const AGENT_VISITOR_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

export const AGENT_REPLY_FORMATS = ["text", "json"] as const;
export type AgentReplyFormat = (typeof AGENT_REPLY_FORMATS)[number];

export const CustomAgentInputSchema = z.strictObject({
  agentId: z.uuid(),
  specHash: z.string().regex(/^[0-9a-f]{64}$/),
  spec: AgentSpecSchema,
  message: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_CHARS),
  contextId: z.string().min(1).max(64).optional(),
  channel: z.enum(AGENT_CHANNELS).optional(),
  visitor: z.string().regex(AGENT_VISITOR_PATTERN).optional(),
  replyFormat: z.enum(AGENT_REPLY_FORMATS).optional(),
});
export type CustomAgentInput = z.infer<typeof CustomAgentInputSchema>;

export function agentPolicySpec(input: Pick<CustomAgentInput, "spec" | "channel">): AgentSpec {
  return input.channel === "embed"
    ? { ...input.spec, approvals: { sideEffects: "deny" } }
    : input.spec;
}
