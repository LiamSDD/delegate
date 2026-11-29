import {
  isWellFormedAgentWebhookToken,
  resolveAgentWebhookToken,
} from "@delegate/db/custom-agents";
import { IntegrationExtrasSchema } from "@delegate/runtime";
import { AGENT_MESSAGE_MAX_CHARS } from "@delegate/sdk/contract";
import { z } from "zod";

import { isInteropEnabled } from "@/flags";

import { type AgentsDeps, busy, startAgentRun } from "../agents/api";
import { agentStore } from "../agents/store";
import { apiError, NO_STORE, readJson, unauthorized } from "../api";
import { bearerToken } from "../api-tokens";
import { siteOrigin } from "../origin";
import { appendEvent, type RunContext } from "../runs";
import type { RateLimiter } from "../session";
import { checkGhlResumeUrl, GHL_PROVIDER } from "./ghl-resume";

export * from "./ghl-resume";

export const GHL_ACTION_BODY_MAX_BYTES = 16 * 1024;
export const GHL_CONTEXT_ID_MAX_CHARS = 64;

const ghlId = z.string().trim().min(1).max(128);

export const GhlActionRequestSchema = z.object({
  data: z.looseObject({
    agent: z.string().trim().min(1).max(64),
    message: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_CHARS),
    resumeUrl: z.string().trim().min(1).max(2048).optional(),
  }),
  extras: IntegrationExtrasSchema.and(
    z.looseObject({ locationId: ghlId, contactId: ghlId.optional(), workflowId: ghlId }),
  ),
  meta: z.looseObject({ key: z.string().min(1).max(128), version: z.string().min(1).max(32) }),
});
export type GhlActionRequest = z.infer<typeof GhlActionRequestSchema>;

export interface GhlDeps extends AgentsDeps {
  hookLimiter: RateLimiter;
}

function notFound(): Response {
  return apiError(404, "not_found", "No agent accepts GoHighLevel actions at this address.");
}

function invalid(error: z.ZodError): Response {
  return apiError(
    400,
    "invalid_request",
    "Send data.agent, data.message, extras.locationId and extras.workflowId as HighLevel does.",
    {
      issues: error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    },
  );
}

function contextIdOf(request: GhlActionRequest): string | undefined {
  const contact = request.extras.contactId;
  return contact !== undefined && contact.length <= GHL_CONTEXT_ID_MAX_CHARS ? contact : undefined;
}

export async function handleGhlAction(request: Request, deps: GhlDeps): Promise<Response> {
  if (!isInteropEnabled("gohighlevel", deps.env, deps.flags)) return notFound();
  const token = bearerToken(request) ?? "";
  if (!isWellFormedAgentWebhookToken(token)) return unauthorized();
  try {
    const app = await deps.api.app();
    const identity = await resolveAgentWebhookToken(app.db, token);
    if (identity === null) return unauthorized();
    const read = await readJson(request, GHL_ACTION_BODY_MAX_BYTES);
    if (read instanceof Response) return read;
    const parsed = GhlActionRequestSchema.safeParse(read.value);
    if (!parsed.success) return invalid(parsed.error);
    const body = parsed.data;
    const session = { userId: identity.userId, workspaceId: identity.workspaceId };
    const agent = await agentStore(app, session).get(identity.agentId);
    if (agent === null) return notFound();
    if (body.data.agent !== agent.id && body.data.agent !== agent.slug) return unauthorized();
    if (!agent.spec.triggers.some((trigger) => trigger.kind === "webhook")) return notFound();
    const quota = deps.hookLimiter.take(agent.id);
    if (!quota.ok) {
      const refused = busy({}, quota.retryAfterMs);
      if (!refused.ok) return refused.response;
    }
    const origin = siteOrigin(request);
    const resumeUrl = body.data.resumeUrl;
    const contextId = contextIdOf(body);
    const started = await startAgentRun(
      app,
      session,
      agent,
      { message: body.data.message, ...(contextId === undefined ? {} : { contextId }) },
      deps.api,
      {},
      {
        quota: "trigger",
        origin: { channel: "trigger", source: "webhook" },
        ...(resumeUrl === undefined
          ? {}
          : {
              onCreated: async (ctx: RunContext) => {
                const checked = checkGhlResumeUrl(resumeUrl);
                await appendEvent(
                  app,
                  ctx,
                  checked.ok
                    ? {
                        type: "integration.resume.requested",
                        payload: {
                          provider: GHL_PROVIDER,
                          url: checked.url.href,
                          origin,
                          extras: body.extras,
                        },
                      }
                    : {
                        type: "integration.resume.refused",
                        payload: {
                          provider: GHL_PROVIDER,
                          host: checked.host,
                          reason: checked.reason,
                        },
                      },
                );
              },
            }),
      },
    );
    if (!started.ok) return started.response;
    return Response.json(
      { status: "pending", runId: started.runId, runUrl: `${origin}/runs/${started.runId}` },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    console.error("gohighlevel action failed", error instanceof Error ? error.name : "");
    return apiError(500, "internal", "The run could not be started.");
  }
}
