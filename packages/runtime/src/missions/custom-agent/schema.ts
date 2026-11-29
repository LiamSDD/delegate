import { z } from "zod";

export const AGENT_REPLY_KIND = "agent-reply";

export const AgentReplySchema = z.object({
  text: z.string().min(1).max(20_000),
  citations: z
    .array(z.object({ url: z.string().min(1).max(2048), title: z.string().max(300) }))
    .max(20),
  toolCalls: z.array(z.object({ tool: z.string().min(1).max(64), ok: z.boolean() })).max(32),
  scope: z.object({ inScope: z.boolean(), reason: z.string().max(300) }).optional(),
  memory: z.object({ recalled: z.number().int().nonnegative() }).optional(),
});
export type AgentReply = z.infer<typeof AgentReplySchema>;
