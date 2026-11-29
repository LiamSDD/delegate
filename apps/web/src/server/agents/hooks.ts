import {
  isWellFormedAgentWebhookToken,
  resolveAgentWebhookToken,
} from "@delegate/db/custom-agents";
import { RunAgentRequestSchema } from "@delegate/sdk/contract";

import { isInteropEnabled } from "@/flags";

import { apiError, NO_STORE, readJson, unauthorized } from "../api";
import { bearerToken } from "../api-tokens";
import { siteOrigin } from "../origin";
import { createRateLimiter, type RateLimiter } from "../session";
import { AGENT_RUN_BODY_MAX_BYTES, type AgentsDeps, busy, startAgentRun } from "./api";
import { agentStore } from "./store";

export const AGENT_HOOK_RUNS_PER_HOUR = 60;

export interface HookDeps extends AgentsDeps {
  hookLimiter: RateLimiter;
}

const limiterHolder = globalThis as typeof globalThis & {
  __delegateAgentHookLimiter?: RateLimiter;
};

export function agentHookLimiter(): RateLimiter {
  limiterHolder.__delegateAgentHookLimiter ??= createRateLimiter({
    limit: AGENT_HOOK_RUNS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });
  return limiterHolder.__delegateAgentHookLimiter;
}

function notFound(): Response {
  return apiError(404, "not_found", "No agent accepts webhook runs at this address.");
}

export async function handleAgentHook(
  request: Request,
  agentId: string,
  deps: HookDeps,
): Promise<Response> {
  if (!isInteropEnabled("agentTriggers", deps.env, deps.flags)) return notFound();
  const token = bearerToken(request) ?? "";
  if (!isWellFormedAgentWebhookToken(token)) return unauthorized();
  try {
    const app = await deps.api.app();
    const identity = await resolveAgentWebhookToken(app.db, token);
    if (identity?.agentId !== agentId) return unauthorized();
    const session = { userId: identity.userId, workspaceId: identity.workspaceId };
    const agent = await agentStore(app, session).get(agentId);
    const accepts = agent?.spec.triggers.some((trigger) => trigger.kind === "webhook") ?? false;
    if (agent === null || !accepts) return notFound();
    const read = await readJson(request, AGENT_RUN_BODY_MAX_BYTES);
    if (read instanceof Response) return read;
    const body = RunAgentRequestSchema.safeParse(read.value);
    if (!body.success)
      return apiError(
        400,
        "invalid_request",
        "Send JSON with a message of 1 to 8,000 characters.",
        {
          issues: body.error.issues.map(
            (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
          ),
        },
      );
    const quota = deps.hookLimiter.take(agentId);
    if (!quota.ok) {
      const refused = busy({}, quota.retryAfterMs);
      if (!refused.ok) return refused.response;
    }
    const started = await startAgentRun(
      app,
      session,
      agent,
      body.data,
      deps.api,
      {},
      { quota: "trigger", origin: { channel: "trigger", source: "webhook" } },
    );
    if (!started.ok) return started.response;
    return Response.json(
      { runId: started.runId, url: `${siteOrigin(request)}/runs/${started.runId}` },
      { status: 202, headers: NO_STORE },
    );
  } catch (error) {
    console.error("agent hook failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The run could not be started.");
  }
}
