import { createRateLimiter, type RateLimiter } from "../session";

export const AGENT_CHANGES_PER_ADDRESS_PER_HOUR = 30;
export const AGENT_TRIGGER_RUNS_PER_WORKSPACE_PER_HOUR = 120;

const HOUR_MS = 60 * 60 * 1000;

export interface AgentLimits {
  changes: RateLimiter;
  triggers: RateLimiter;
}

const holder = globalThis as typeof globalThis & { __delegateAgentLimits?: AgentLimits };

export function agentLimits(): AgentLimits {
  holder.__delegateAgentLimits ??= {
    changes: createRateLimiter({ limit: AGENT_CHANGES_PER_ADDRESS_PER_HOUR, windowMs: HOUR_MS }),
    triggers: createRateLimiter({
      limit: AGENT_TRIGGER_RUNS_PER_WORKSPACE_PER_HOUR,
      windowMs: HOUR_MS,
    }),
  };
  return holder.__delegateAgentLimits;
}
