import { createRateLimiter, type RateLimiter } from "../session";

export const AGENT_CHANGES_PER_ADDRESS_PER_HOUR = 30;
export const AGENT_TRIGGER_RUNS_PER_WORKSPACE_PER_HOUR = 120;
export const AGENT_EMBED_RUNS_PER_AGENT_PER_HOUR = 240;
export const AGENT_CHECK_RUNS_PER_WORKSPACE_PER_HOUR = 100;

const HOUR_MS = 60 * 60 * 1000;

export interface AgentLimits {
  changes: RateLimiter;
  triggers: RateLimiter;
  embed?: RateLimiter;
  checks?: RateLimiter;
}

export type AgentRunQuota = "session" | "trigger" | "embed" | "check";

const holder = globalThis as typeof globalThis & { __delegateAgentLimits?: Required<AgentLimits> };

export function agentLimits(): Required<AgentLimits> {
  holder.__delegateAgentLimits ??= {
    changes: createRateLimiter({ limit: AGENT_CHANGES_PER_ADDRESS_PER_HOUR, windowMs: HOUR_MS }),
    triggers: createRateLimiter({
      limit: AGENT_TRIGGER_RUNS_PER_WORKSPACE_PER_HOUR,
      windowMs: HOUR_MS,
    }),
    embed: createRateLimiter({ limit: AGENT_EMBED_RUNS_PER_AGENT_PER_HOUR, windowMs: HOUR_MS }),
    checks: createRateLimiter({
      limit: AGENT_CHECK_RUNS_PER_WORKSPACE_PER_HOUR,
      windowMs: HOUR_MS,
    }),
  };
  return holder.__delegateAgentLimits;
}

export function quotaLimiter(
  limits: AgentLimits,
  quota: Exclude<AgentRunQuota, "session">,
): RateLimiter {
  if (quota === "embed") return limits.embed ?? agentLimits().embed;
  if (quota === "check") return limits.checks ?? agentLimits().checks;
  return limits.triggers;
}
