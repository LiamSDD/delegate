import { z } from "zod";

import { type AgentMemorySettings } from "./spec";

export const AGENT_MEMORY_LIMITS = {
  recall: 12,
  factChars: 200,
  perTurn: 5,
  extractTokens: 500,
  messageChars: 4000,
  replyChars: 4000,
  storedPerScope: 200,
} as const;

export const AGENT_MEMORY_SCOPES = ["visitor", "global"] as const;
export const AgentMemoryScopeSchema = z.enum(AGENT_MEMORY_SCOPES);
export type AgentMemoryScope = z.infer<typeof AgentMemoryScopeSchema>;

export const AgentMemoryFactTextSchema = z
  .string()
  .trim()
  .min(3)
  .max(AGENT_MEMORY_LIMITS.factChars);

export const AgentMemoryExtractionSchema = z.object({
  facts: z
    .array(
      z.object({
        text: AgentMemoryFactTextSchema,
        scope: AgentMemoryScopeSchema.catch("visitor"),
      }),
    )
    .max(AGENT_MEMORY_LIMITS.perTurn),
});
export type AgentMemoryExtraction = z.infer<typeof AgentMemoryExtractionSchema>;

export interface AgentMemoryFact {
  id: string;
  scope: AgentMemoryScope;
  text: string;
  updatedAt: string;
}

export interface AgentMemoryRequest {
  agentId: string;
  visitor: string | null;
  settings: AgentMemorySettings;
}

export interface AgentMemoryAccess {
  recall(
    request: AgentMemoryRequest & { limit: number; query?: string | undefined },
  ): Promise<AgentMemoryFact[]>;
  remember(
    request: AgentMemoryRequest & {
      runId: string;
      facts: readonly { scope: AgentMemoryScope; text: string }[];
    },
  ): Promise<number>;
}

export const AgentScopeVerdictSchema = z.object({
  inScope: z.boolean(),
  reason: z.string().trim().max(300).catch(""),
});
export type AgentScopeVerdict = z.infer<typeof AgentScopeVerdictSchema>;
