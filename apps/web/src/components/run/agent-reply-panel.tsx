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

import { cn } from "@/lib/utils";

import { docBody, docCard } from "./brief-panel";
import type { MissionPanelProps } from "./panels/types";
import { Chip, Eyebrow, PanelHeading, PanelPlaceholder } from "./primitives";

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
      <PanelHeading id="agent-reply-heading" title="Reply" />
      {message === null ? null : (
        <div className="flex flex-col gap-1.5">
          <Eyebrow>Message</Eyebrow>
          <p className="card-muted max-w-prose px-4 py-3 text-sm break-words whitespace-pre-wrap text-text">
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
          <PanelPlaceholder
            waiting={running}
            waitingText="The reply appears here once the agent has answered. Side effects it asks for wait for your approval above."
            emptyText="This run produced no reply."
          >
            <span className="skeleton h-3 w-11/12" />
            <span className="skeleton h-3 w-4/5" />
            <span className="skeleton h-3 w-2/3" />
          </PanelPlaceholder>
        )
      ) : (
        <article className={cn(docCard, "animate-fade-in")}>
          <div className={docBody}>
            <p className="max-w-prose text-sm leading-6 break-words whitespace-pre-wrap text-text @xl:text-base @xl:leading-7">
              {reply.text}
            </p>
          </div>
          {reply.citations.length === 0 ? null : (
            <div className="flex flex-col gap-2 border-t border-border bg-surface-2/50 px-4 py-4 @xl:px-8">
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
            <div className="flex flex-col gap-2 border-t border-border px-4 py-4 @xl:px-8">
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
        </article>
      )}
    </section>
  );
}
