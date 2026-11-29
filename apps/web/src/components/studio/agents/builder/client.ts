import { type AgentSpec, AgentReplySchema, AGENT_REPLY_KIND } from "@delegate/runtime";
import { parseSse } from "@delegate/sdk";
import { z } from "zod";

export type ChatProgress =
  | { kind: "started"; runId: string; webUrl: string }
  | { kind: "working"; text: string }
  | { kind: "approval"; text: string }
  | { kind: "reply"; text: string; citations: { url: string; title: string }[] }
  | { kind: "failed"; message: string }
  | { kind: "done" };

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

async function failureMessage(response: Response): Promise<string> {
  const body = ErrorBody.safeParse(await response.json().catch(() => null));
  return body.success ? body.data.error.message : `Request failed (${String(response.status)})`;
}

const StartedSchema = z.object({ runId: z.uuid(), webUrl: z.string() });

const StreamEventSchema = z.object({
  seq: z.number().int(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

const MAX_RECONNECTS = 20;

function progressOf(event: z.infer<typeof StreamEventSchema>): ChatProgress | null {
  const payload = event.payload;
  if (event.type === "step.started") return { kind: "working", text: "Reading the message" };
  if (event.type === "tool.called")
    return {
      kind: "working",
      text: `Calling ${typeof payload.tool === "string" ? payload.tool : "a tool"}`,
    };
  if (event.type === "approval.requested")
    return {
      kind: "approval",
      text: `Waiting for your approval: ${typeof payload.summary === "string" ? payload.summary : "a side effect"}`,
    };
  if (event.type === "artifact.created" && payload.kind === AGENT_REPLY_KIND) {
    const reply = AgentReplySchema.safeParse(payload.content);
    if (reply.success)
      return { kind: "reply", text: reply.data.text, citations: reply.data.citations };
  }
  if (event.type === "run.failed") {
    const error = z.object({ error: z.object({ message: z.string() }) }).safeParse(payload);
    return {
      kind: "failed",
      message: error.success ? error.data.error.message : "The run failed.",
    };
  }
  return null;
}

export async function* runTestChat(
  fetchImpl: typeof fetch,
  agentId: string,
  message: string,
  signal?: AbortSignal,
  contextId?: string,
): AsyncGenerator<ChatProgress> {
  const response = await fetchImpl(`/api/agents/${encodeURIComponent(agentId)}/runs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, ...(contextId === undefined ? {} : { contextId }) }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    yield { kind: "failed", message: await failureMessage(response) };
    return;
  }
  const started = StartedSchema.parse(await response.json());
  yield { kind: "started", runId: started.runId, webUrl: started.webUrl };
  let after = 0;
  for (let attempt = 0; attempt < MAX_RECONNECTS; attempt += 1) {
    const stream = await fetchImpl(
      `/api/runs/${started.runId}/events${after > 0 ? `?after=${String(after)}` : ""}`,
      { headers: { accept: "text/event-stream" }, ...(signal === undefined ? {} : { signal }) },
    );
    if (stream.status === 204) break;
    if (!stream.ok || stream.body === null) {
      yield { kind: "failed", message: await failureMessage(stream) };
      return;
    }
    let ended = false;
    for await (const frame of parseSse(stream.body, signal)) {
      if (frame.event === "stream.end") {
        ended = true;
        break;
      }
      if (frame.event === "stream.rotate" || frame.event === "stream.error") break;
      const parsed = StreamEventSchema.safeParse(JSON.parse(frame.data));
      if (!parsed.success) continue;
      after = Math.max(after, parsed.data.seq);
      const progress = progressOf(parsed.data);
      if (progress !== null) yield progress;
      if (parsed.data.type === "run.failed") return;
      if (parsed.data.type === "run.completed") ended = true;
    }
    if (ended || signal?.aborted === true) break;
  }
  yield { kind: "done" };
}

export function newConversationId(): string {
  return crypto.randomUUID();
}

export interface SavedAgent {
  id: string;
  version: number;
  indexRunId: string | null;
  indexDeferred: boolean;
}

const SavedAgentSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  indexRunId: z.uuid().nullable(),
  indexDeferred: z.boolean(),
});

export function savedNotice(saved: SavedAgent): string {
  const base = `Saved as version ${String(saved.version)}.`;
  if (saved.indexRunId !== null)
    return `${base} Indexing the website in run ${saved.indexRunId.slice(0, 8)}; the agent cites it once that run finishes.`;
  if (saved.indexDeferred)
    return `${base} Indexing the website has not started yet; save again in a minute to start it.`;
  return base;
}

export async function saveAgent(
  fetchImpl: typeof fetch,
  spec: AgentSpec,
  existing: { agentId: string; version: number } | null,
): Promise<SavedAgent> {
  const response = await fetchImpl(
    existing === null ? "/api/agents" : `/api/agents/${existing.agentId}`,
    {
      method: existing === null ? "POST" : "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(existing === null ? { spec } : { spec, version: existing.version }),
    },
  );
  if (!response.ok) throw new Error(await failureMessage(response));
  return SavedAgentSchema.parse(await response.json());
}
