import { z } from "zod";

import { AgentSpecSchema } from "../../agents/spec";

export const AGENT_MESSAGE_MAX_CHARS = 8000;

export const CustomAgentInputSchema = z.strictObject({
  agentId: z.uuid(),
  specHash: z.string().regex(/^[0-9a-f]{64}$/),
  spec: AgentSpecSchema,
  message: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_CHARS),
  contextId: z.string().min(1).max(64).optional(),
});
export type CustomAgentInput = z.infer<typeof CustomAgentInputSchema>;
