"use client";

import { useRef, useState } from "react";

import { type ChatProgress, runTestChat } from "./client";
import { BUILDER_COPY } from "./draft";
import { noticeClass, primaryButton, toneClass } from "./fields";

interface Turn {
  message: string;
  runUrl: string | null;
  progress: string[];
  reply: Extract<ChatProgress, { kind: "reply" }> | null;
  failure: string | null;
  done: boolean;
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

  if (agentId === null)
    return (
      <p className="rounded-lg border border-dashed border-border p-4 text-sm text-pretty text-text-muted">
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
    try {
      for await (const step of runTestChat(
        fetchImpl ?? ((input, init) => fetch(input, init)),
        agentId,
        text,
        controller.current.signal,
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
    <div className="flex min-w-0 flex-col gap-4">
      {turns.length === 0 ? (
        <p className="text-sm text-text-muted">
          Send a message to run the saved agent. Each message is a real run with its own event log.
        </p>
      ) : (
        <ol className="flex flex-col gap-6" aria-live="polite">
          {turns.map((turn, index) => (
            <li key={String(index)} className="flex min-w-0 flex-col gap-2">
              <p className="max-w-[85%] self-end rounded-lg border border-border bg-surface px-3 py-2 text-sm whitespace-pre-wrap break-words text-text">
                {turn.message}
              </p>
              {turn.progress.length > 0 && turn.reply === null && turn.failure === null ? (
                <p className="flex items-center gap-2 text-xs text-text-subtle">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
                  />
                  {turn.progress.at(-1)}
                </p>
              ) : null}
              {turn.reply === null ? null : (
                <div className="flex max-w-[92%] min-w-0 flex-col gap-2 self-start rounded-lg bg-surface-2 px-3 py-2">
                  <p className="text-sm leading-6 whitespace-pre-wrap break-words text-text">
                    {turn.reply.text}
                  </p>
                  {turn.reply.citations.length === 0 ? null : (
                    <ul className="flex flex-col gap-1 border-t border-border pt-2">
                      {turn.reply.citations.map((citation, cited) => (
                        <li key={citation.url} className="text-xs break-all text-text-subtle">
                          {`[${String(cited + 1)}] ${citation.title || citation.url}`}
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
                <a href={turn.runUrl} className="link self-start text-xs hover:underline">
                  {turn.done ? "Open the run" : "Working… open the run"}
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
      <form
        className="flex flex-col rounded-xl border border-border bg-surface transition-colors focus-within:border-accent"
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
          className="min-h-20 w-full resize-none bg-transparent px-3 pt-3 text-sm leading-6 text-text outline-none placeholder:text-text-subtle"
          maxLength={8000}
          placeholder="Message the saved agent"
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
          }}
        />
        <div className="flex items-center justify-end gap-2 px-3 pb-3">
          <button
            type="submit"
            className={`${primaryButton} btn-sm`}
            disabled={busy || message.trim() === ""}
          >
            {busy ? "Running…" : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}
