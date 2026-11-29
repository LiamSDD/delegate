import {
  AGENT_REPLY_KIND,
  type AgentReplyFormat,
  AgentReplySchema,
  UsageSchema,
} from "@delegate/runtime";
import { z } from "zod";

import type { ApiDeps } from "../api";
import { startAgentRun } from "../agents/api";
import { agentStore } from "../agents/store";
import type { AppDatabase } from "../db";
import { getRunRecord, readAllEvents } from "../runs";
import type { GuestSession } from "../session";
import type { AgentRunSource } from "./agent-events";

export type AgentOutcome =
  | { status: "pending" }
  | { status: "done"; text: string; model: string | null; durationMs: number | null }
  | { status: "failed"; error: string; model: string | null; durationMs: number | null };

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });
const FailedPayload = z.object({ error: z.object({ message: z.string() }) });

export async function startFlowAgentRun(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  message: string,
  deps: ApiDeps,
  origin: AgentRunSource,
  conversation: { contextId?: string; replyFormat?: AgentReplyFormat } = {},
): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  const agent = await agentStore(app, session).get(agentId);
  if (agent?.workspaceId !== session.workspaceId)
    return { ok: false, error: "The agent no longer exists in this workspace." };
  const trimmed = message.trim();
  if (trimmed === "") return { ok: false, error: "The message to the agent is empty." };
  const started = await startAgentRun(
    app,
    session,
    agent,
    {
      message: trimmed.slice(0, 8000),
      ...(conversation.contextId === undefined ? {} : { contextId: conversation.contextId }),
    },
    deps,
    {},
    {
      quota: "trigger",
      origin: { channel: "trigger", source: origin, replyFormat: conversation.replyFormat },
    },
  );
  if (started.ok) return { ok: true, runId: started.runId };
  const body = ErrorBody.safeParse(await started.response.json().catch(() => null));
  return {
    ok: false,
    error: body.success ? body.data.error.message : "The agent run could not be started.",
  };
}

export async function readAgentOutcome(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
): Promise<AgentOutcome> {
  const record = await getRunRecord(app, session.userId, runId);
  if (record === null)
    return { status: "failed", error: "The run no longer exists.", model: null, durationMs: null };
  if (record.status !== "completed" && record.status !== "failed") return { status: "pending" };
  const events = await readAllEvents(app, session.userId, runId);
  let model: string | null = null;
  let text: string | null = null;
  let error: string | null = null;
  for (const event of events) {
    if (event.type === "usage.updated") {
      const usage = UsageSchema.safeParse(event.payload);
      if (usage.success) model = `${usage.data.provider}/${usage.data.model}`;
    }
    if (event.type === "artifact.created") {
      const payload = z.object({ kind: z.string(), content: z.unknown() }).safeParse(event.payload);
      if (payload.success && payload.data.kind === AGENT_REPLY_KIND) {
        const reply = AgentReplySchema.safeParse(payload.data.content);
        if (reply.success) text = reply.data.text;
      }
    }
    if (event.type === "run.failed") {
      const failed = FailedPayload.safeParse(event.payload);
      error = failed.success ? failed.data.error.message : "The run failed.";
    }
  }
  const finishedAt = record.finishedAt ?? record.lastEventAt;
  const durationMs =
    finishedAt === null ? null : Math.max(0, finishedAt.getTime() - record.createdAt.getTime());
  if (record.status === "completed" && text !== null)
    return { status: "done", text, model, durationMs };
  return {
    status: "failed",
    error: error ?? "The agent finished without a reply.",
    model,
    durationMs,
  };
}

export async function awaitAgentOutcome(
  app: AppDatabase,
  session: GuestSession,
  runId: string,
  wait: { until: number; pollMs: number; now: () => Date; sleep: (ms: number) => Promise<void> },
): Promise<AgentOutcome> {
  for (;;) {
    const outcome = await readAgentOutcome(app, session, runId);
    if (outcome.status !== "pending") return outcome;
    const left = wait.until - wait.now().getTime();
    if (left <= 0) return outcome;
    await wait.sleep(Math.min(wait.pollMs, left));
  }
}
