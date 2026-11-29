"use client";

import { ArrowUp, MessageSquarePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { type ChatProgress, newConversationId, runTestChat } from "./client";
import { BUILDER_COPY } from "./draft";
import { noticeClass, toneClass } from "./fields";

interface Turn {
  message: string;
  runUrl: string | null;
  progress: string[];
  reply: Extract<ChatProgress, { kind: "reply" }> | null;
  failure: string | null;
  done: boolean;
}

function Working({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 text-xs text-text-subtle">
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
      />
      <span key={text} className="animate-fade-in">
        {text}
      </span>
    </p>
  );
}

export function TestChat({
  agentId,
  fetchImpl,
}: {
  agentId: string | null;
  fetchImpl?: typeof fetch;
}) {
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const conversation = useRef<string | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = log.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [turns]);

  if (agentId === null)
    return (
      <p className="rounded-lg border border-dashed border-border-strong bg-surface-2/60 px-4 py-6 text-center text-sm text-pretty text-text-muted">
        {BUILDER_COPY.saveFirst}
      </p>
    );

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
      { message: text, runUrl: null, progress: [], reply: null, failure: null, done: false },
    ]);
    controller.current = new AbortController();
    conversation.current ??= newConversationId();
    try {
      for await (const step of runTestChat(
        fetchImpl ?? ((input, init) => fetch(input, init)),
        agentId,
        text,
        controller.current.signal,
        conversation.current,
      )) {
        if (step.kind === "started")
          patchLast((turn) => ({ ...turn, runUrl: `/runs/${step.runId}` }));
        else if (step.kind === "working" || step.kind === "approval")
          patchLast((turn) => ({ ...turn, progress: [...turn.progress, step.text] }));
        else if (step.kind === "reply") patchLast((turn) => ({ ...turn, reply: step }));
        else if (step.kind === "failed") patchLast((turn) => ({ ...turn, failure: step.message }));
        else patchLast((turn) => ({ ...turn, done: true }));
      }
    } catch (error) {
      if (!controller.current.signal.aborted)
        patchLast((turn) => ({
          ...turn,
          failure: error instanceof Error ? error.message : "The run could not be followed.",
        }));
    } finally {
      patchLast((turn) => ({ ...turn, done: true }));
      setBusy(false);
    }
  };

  return (
    <div className="card flex h-[min(44rem,calc(100dvh-18rem))] min-h-[24rem] min-w-0 flex-col overflow-hidden">
      <div
        ref={log}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-5 @lg:px-6"
      >
        {turns.length === 0 ? (
          <div className="m-auto flex max-w-sm flex-col items-center gap-1.5 px-4 text-center">
            <p className="title-card">Try the saved agent</p>
            <p className="text-sm text-pretty text-text-muted">
              Each message is a real run with its own event log. The agent sees the earlier messages
              of this conversation.
            </p>
          </div>
        ) : (
          <ol className="flex flex-col gap-7" aria-live="polite">
            {turns.map((turn, index) => (
              <li key={String(index)} className="flex min-w-0 animate-fade-in flex-col gap-3">
                <p className="max-w-[85%] self-end rounded-xl bg-surface-2 px-4 py-2.5 text-sm leading-6 whitespace-pre-wrap break-words text-text">
                  {turn.message}
                </p>
                {turn.reply === null && turn.failure === null && !turn.done ? (
                  <Working text={turn.progress.at(-1) ?? "Starting the run…"} />
                ) : null}
                {turn.reply === null ? null : (
                  <div className="flex min-w-0 animate-fade-in flex-col gap-3">
                    <p className="text-sm leading-7 whitespace-pre-wrap break-words text-text">
                      {turn.reply.text}
                    </p>
                    {turn.reply.citations.length === 0 ? null : (
                      <ul className="flex min-w-0 flex-wrap gap-1.5">
                        {turn.reply.citations.map((citation, cited) => (
                          <li key={citation.url} className="chip min-w-0">
                            <span className="text-text-subtle tabular">{String(cited + 1)}</span>
                            <span className="min-w-0 truncate">
                              {citation.title || citation.url}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {turn.failure === null ? null : (
                  <p className={`${noticeClass} ${toneClass.error}`} role="alert">
                    {turn.failure}
                  </p>
                )}
                {turn.runUrl === null ? null : (
                  <a href={turn.runUrl} className="link self-start text-xs">
                    {turn.done ? "Open the run" : "Working… open the run"}
                  </a>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="px-3 pb-3 @lg:px-4 @lg:pb-4">
        <form
          className="flex flex-col rounded-xl border border-border bg-surface shadow-xs transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label htmlFor="test-chat-message" className="sr-only">
            Message
          </label>
          <textarea
            id="test-chat-message"
            rows={2}
            className="max-h-48 min-h-16 w-full resize-none bg-transparent px-4 pt-3 text-sm leading-6 text-text outline-none placeholder:text-text-subtle"
            maxLength={8000}
            placeholder="Message the saved agent"
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-2">
            <span className="min-w-0 truncate px-1 text-2xs text-text-subtle">
              Enter to send · Shift+Enter for a new line
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {turns.length > 0 ? (
                <button
                  type="button"
                  aria-label="New conversation"
                  title="New conversation"
                  className="btn btn-ghost btn-icon btn-sm"
                  disabled={busy}
                  onClick={() => {
                    conversation.current = null;
                    setTurns([]);
                  }}
                >
                  <MessageSquarePlus className="size-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || message.trim() === ""}
              >
                {busy ? "Running…" : "Send"}
                {busy ? null : <ArrowUp aria-hidden="true" />}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
