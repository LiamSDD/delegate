"use client";

import { parseSse } from "@delegate/sdk";
import { ArrowUp, MessageSquarePlus, X } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { EMBED_CLOSE_MESSAGE, type EmbedLook, readableOn } from "@/lib/agents/embed";

const MAX_MESSAGE = 4000;

const ProgressSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("started"), runId: z.string() }),
  z.object({ kind: z.literal("working"), text: z.string() }),
  z.object({ kind: z.literal("waiting"), text: z.string() }),
  z.object({
    kind: z.literal("reply"),
    text: z.string(),
    citations: z.array(z.object({ url: z.string(), title: z.string() })),
  }),
  z.object({ kind: z.literal("failed"), message: z.string() }),
  z.object({ kind: z.literal("timeout") }),
  z.object({ kind: z.literal("done") }),
]);

const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

interface Turn {
  message: string;
  status: string | null;
  reply: { text: string; citations: { url: string; title: string }[] } | null;
  failure: string | null;
}

function initials(name: string): string {
  const [first = "", second = ""] = name.trim().split(/\s+/);
  const letters = second === "" ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`;
  return letters === "" ? "A" : letters.toUpperCase();
}

function visitorId(agentId: string): string | undefined {
  const key = `delegate-visitor-${agentId}`;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved !== null && /^[A-Za-z0-9_-]{8,80}$/.test(saved)) return saved;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(key, fresh);
    return fresh;
  } catch {
    return undefined;
  }
}

export function AgentEmbedChat({
  agentId,
  name,
  description,
  widget,
  look,
}: {
  agentId: string;
  name: string;
  description: string;
  widget: boolean;
  look: EmbedLook;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const visitor = useRef<string | undefined>(undefined);
  const conversation = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    visitor.current = visitorId(agentId);
  }, [agentId]);

  useEffect(() => {
    if (look.theme === "auto") return;
    document.documentElement.dataset.theme = look.theme;
  }, [look.theme]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  const patchLast = (change: (turn: Turn) => Turn) => {
    setTurns((current) =>
      current.map((turn, index) => (index === current.length - 1 ? change(turn) : turn)),
    );
  };

  const send = async () => {
    const text = message.trim();
    if (text === "" || busy) return;
    setBusy(true);
    setMessage("");
    setTurns((current) => [
      ...current,
      { message: text, status: null, reply: null, failure: null },
    ]);
    conversation.current ??= crypto.randomUUID();
    try {
      const response = await fetch(`/api/embed/agents/${agentId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          contextId: conversation.current,
          ...(visitor.current === undefined ? {} : { visitor: visitor.current }),
        }),
      });
      if (!response.ok || response.body === null) {
        const failure = ErrorBody.safeParse(await response.json().catch(() => null));
        patchLast((turn) => ({
          ...turn,
          failure: failure.success ? failure.data.error.message : "The message could not be sent.",
        }));
        return;
      }
      for await (const frame of parseSse(response.body)) {
        const parsed = ProgressSchema.safeParse(JSON.parse(frame.data));
        if (!parsed.success) continue;
        const progress = parsed.data;
        if (progress.kind === "working" || progress.kind === "waiting")
          patchLast((turn) => ({ ...turn, status: progress.text }));
        else if (progress.kind === "reply")
          patchLast((turn) => ({
            ...turn,
            status: null,
            reply: { text: progress.text, citations: progress.citations },
          }));
        else if (progress.kind === "failed")
          patchLast((turn) => ({ ...turn, status: null, failure: progress.message }));
        else if (progress.kind === "timeout")
          patchLast((turn) =>
            turn.reply === null
              ? {
                  ...turn,
                  status: null,
                  failure: "The reply is taking too long. Try again in a minute.",
                }
              : turn,
          );
      }
    } catch {
      patchLast((turn) => ({
        ...turn,
        failure: "The connection dropped before the reply arrived.",
      }));
    } finally {
      setBusy(false);
    }
  };

  const accentStyle: CSSProperties | undefined =
    look.accent === null
      ? undefined
      : ({
          "--accent": look.accent,
          "--accent-fg": readableOn(look.accent),
          "--focus": look.accent,
        } as CSSProperties);

  return (
    <div className="flex h-full flex-col bg-surface text-text" style={accentStyle}>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-xs font-medium text-accent-fg"
        >
          {initials(name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="title-card truncate">{name}</h1>
          {description === "" ? null : (
            <p className="truncate text-2xs text-text-subtle">{description}</p>
          )}
        </div>
        {turns.length > 0 ? (
          <button
            type="button"
            aria-label="New conversation"
            title="New conversation"
            disabled={busy}
            onClick={() => {
              conversation.current = null;
              setTurns([]);
            }}
            className="btn btn-ghost btn-icon btn-sm"
          >
            <MessageSquarePlus className="size-4" aria-hidden="true" />
          </button>
        ) : null}
        {widget ? (
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              window.parent.postMessage({ type: EMBED_CLOSE_MESSAGE }, "*");
            }}
            className="btn btn-ghost btn-icon btn-sm"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </header>
      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4"
        aria-live="polite"
      >
        {turns.length === 0 ? (
          <p className="m-auto max-w-xs text-center text-sm text-pretty text-text-muted">
            Ask {name} a question.
          </p>
        ) : (
          <ol className="flex flex-col gap-5">
            {turns.map((turn, index) => (
              <li key={String(index)} className="flex min-w-0 animate-fade-in flex-col gap-2.5">
                <p className="max-w-[85%] self-end rounded-xl bg-accent px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-accent-fg">
                  {turn.message}
                </p>
                {turn.reply === null ? null : (
                  <div className="flex min-w-0 animate-fade-in flex-col gap-2">
                    <p className="text-sm leading-6 break-words whitespace-pre-wrap text-text">
                      {turn.reply.text}
                    </p>
                    {turn.reply.citations.length === 0 ? null : (
                      <ol className="flex min-w-0 flex-wrap gap-1.5">
                        {turn.reply.citations.map((citation, cited) => (
                          <li
                            key={`${citation.title}-${String(cited)}`}
                            className="min-w-0 max-w-full"
                          >
                            {citation.url === "" ? (
                              <span className="chip">
                                <span className="text-text-subtle tabular">
                                  {String(cited + 1)}
                                </span>
                                <span className="min-w-0 truncate">{citation.title}</span>
                              </span>
                            ) : (
                              <a
                                href={citation.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="chip"
                              >
                                <span className="text-text-subtle tabular">
                                  {String(cited + 1)}
                                </span>
                                <span className="min-w-0 truncate">
                                  {citation.title || citation.url}
                                </span>
                              </a>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
                {turn.reply === null && turn.failure === null ? (
                  <p className="flex items-center gap-2 text-xs text-text-subtle">
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
                    />
                    <span key={turn.status ?? ""} className="animate-fade-in">
                      {turn.status ?? "Sending…"}
                    </span>
                  </p>
                ) : null}
                {turn.failure === null ? null : (
                  <p
                    role="alert"
                    className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
                  >
                    {turn.failure}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
        <div ref={end} />
      </div>
      <form
        className="m-3 mt-0 flex items-end gap-2 rounded-xl border border-border bg-surface p-1.5 shadow-xs transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor="agent-embed-message" className="sr-only">
          Message
        </label>
        <textarea
          id="agent-embed-message"
          rows={1}
          maxLength={MAX_MESSAGE}
          value={message}
          placeholder="Write a message"
          onChange={(event) => {
            setMessage(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          className="max-h-32 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-text outline-none placeholder:text-text-subtle"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={busy || message.trim() === ""}
          className="btn btn-accent btn-icon btn-sm"
        >
          <ArrowUp className="size-4" aria-hidden="true" />
        </button>
      </form>
      <p className="border-t border-border px-4 py-2 text-center text-2xs text-text-subtle">
        Powered by Delegate · answers may be wrong; check the sources
      </p>
    </div>
  );
}
