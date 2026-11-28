"use client";

import {
  AGENT_REPLY_KIND,
  type AgentReply,
  AgentReplySchema,
  type RunEvent,
} from "@delegate/runtime";
import { FileWarning } from "lucide-react";
import { useMemo } from "react";
import { z } from "zod";

import type { MissionPanelProps } from "./panels/types";
import { Chip, Eyebrow } from "./primitives";

const MessageInputSchema = z.looseObject({ message: z.string().min(1) });

interface AgentReplyView {
  message: string | null;
  reply: AgentReply | null;
  invalid: boolean;
}

export function agentReplyView(events: readonly RunEvent[]): AgentReplyView {
  let message: string | null = null;
  let reply: AgentReply | null = null;
  let invalid = false;
  for (const event of events) {
    if (event.type === "run.created") {
      const input = MessageInputSchema.safeParse(event.payload.input);
      if (input.success) message = input.data.message;
    }
    if (event.type === "artifact.created" && event.payload.kind === AGENT_REPLY_KIND) {
      const parsed = AgentReplySchema.safeParse(event.payload.content);
      reply = parsed.success ? parsed.data : null;
      invalid = !parsed.success;
    }
  }
  return { message, reply, invalid };
}

function isWebLink(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const protocol = new URL(url).protocol;
  return protocol === "https:" || protocol === "http:";
}

export function AgentReplyPanel({ events, running }: MissionPanelProps) {
  const { message, reply, invalid } = useMemo(() => agentReplyView(events), [events]);

  return (
    <section aria-labelledby="agent-reply-heading" className="flex flex-col gap-5">
      <h2 id="agent-reply-heading">
        <Eyebrow>Reply</Eyebrow>
      </h2>
      {message === null ? null : (
        <div className="flex flex-col gap-2">
          <Eyebrow>Message</Eyebrow>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm break-words whitespace-pre-wrap text-text">
            {message}
          </p>
        </div>
      )}
      {invalid ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-soft/40 px-3 py-2.5 text-sm"
        >
          <FileWarning className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          <p className="text-text">
            The reply did not match the expected schema, so it is not rendered. Nothing was guessed.
          </p>
        </div>
      ) : null}
      {reply === null ? (
        invalid ? null : (
          <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border px-4 py-6 text-sm text-text-muted">
            {running
              ? "The reply appears here once the agent has answered. Side effects it asks for wait for your approval above."
              : "This run produced no reply."}
            {running ? (
              <div aria-hidden="true" className="flex flex-col gap-2">
                <span className="h-20 rounded-lg bg-surface-2 motion-safe:animate-pulse" />
              </div>
            ) : null}
          </div>
        )
      ) : (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface px-4 py-4">
          <p className="text-sm break-words whitespace-pre-wrap text-text">{reply.text}</p>
          {reply.citations.length === 0 ? null : (
            <div className="flex flex-col gap-2">
              <Eyebrow>Sources</Eyebrow>
              <ol className="flex flex-col gap-1">
                {reply.citations.map((citation, index) => (
                  <li
                    key={`${citation.url}-${String(index)}`}
                    className="font-mono text-2xs break-all text-text-subtle"
                  >
                    {`[${String(index + 1)}] `}
                    {isWebLink(citation.url) ? (
                      <a
                        href={citation.url}
                        rel="noopener noreferrer nofollow"
                        target="_blank"
                        className="text-accent hover:underline"
                      >
                        {citation.title || citation.url}
                      </a>
                    ) : (
                      citation.title || citation.url
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {reply.toolCalls.length === 0 ? null : (
            <div className="flex flex-col gap-2">
              <Eyebrow>Tool calls</Eyebrow>
              <ul className="flex flex-wrap gap-2">
                {reply.toolCalls.map((call, index) => (
                  <li key={`${call.tool}-${String(index)}`}>
                    <Chip tone={call.ok ? "success" : "danger"}>
                      {`${call.tool} ${call.ok ? "ok" : "failed"}`}
                    </Chip>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
