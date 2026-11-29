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
import { Chip, emptyCard, Eyebrow, panelTitle } from "./primitives";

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
    <section aria-labelledby="agent-reply-heading" className="flex flex-col gap-4">
      <h2 id="agent-reply-heading" className={panelTitle}>
        Reply
      </h2>
      {message === null ? null : (
        <div className="flex flex-col gap-1.5">
          <Eyebrow>Message</Eyebrow>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm break-words whitespace-pre-wrap text-text">
            {message}
          </p>
        </div>
      )}
      {invalid ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm"
        >
          <FileWarning className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          <p className="text-text">
            The reply did not match the expected schema, so it is not rendered. Nothing was guessed.
          </p>
        </div>
      ) : null}
      {reply === null ? (
        invalid ? null : (
          <div className={emptyCard}>
            <p>
              {running
                ? "The reply appears here once the agent has answered. Side effects it asks for wait for your approval above."
                : "This run produced no reply."}
            </p>
            {running ? (
              <div aria-hidden="true" className="flex flex-col gap-2">
                <span className="skeleton h-3 w-11/12" />
                <span className="skeleton h-3 w-4/5" />
                <span className="skeleton h-3 w-2/3" />
              </div>
            ) : null}
          </div>
        )
      ) : (
        <div className="card flex flex-col gap-4 p-4">
          <p className="text-sm leading-6 break-words whitespace-pre-wrap text-text">
            {reply.text}
          </p>
          {reply.citations.length === 0 ? null : (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <Eyebrow>Sources</Eyebrow>
              <ol className="flex flex-col gap-1.5">
                {reply.citations.map((citation, index) => (
                  <li
                    key={`${citation.url}-${String(index)}`}
                    className="text-xs break-all text-text-subtle tabular"
                  >
                    {`[${String(index + 1)}] `}
                    {isWebLink(citation.url) ? (
                      <a
                        href={citation.url}
                        rel="noopener noreferrer nofollow"
                        target="_blank"
                        className="link"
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
            <div className="flex flex-col gap-2 border-t border-border pt-4">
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
