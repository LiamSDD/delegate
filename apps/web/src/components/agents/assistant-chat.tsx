"use client";

import { ArrowUp, CircleSlash, MessageSquarePlus, Square, TriangleAlert } from "lucide-react";
import {
  type SyntheticEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { z } from "zod";

import {
  applyAnswerEvent,
  type AssistantMessage,
  type ChatMessage,
  createSseParser,
  historyFor,
  REFUSAL_COPY,
  splitAnswer,
} from "@/lib/agents/chat";
import { AGENT_COMMAND_EVENT } from "@/lib/commands";
import type { AnswerEvent } from "@/lib/m3-contract";
import { hostOf } from "@/lib/runs/build-agent";
import { cn } from "@/lib/utils";

import { CitationPopover } from "./citation-popover";

const errorBody = z.object({ error: z.object({ message: z.string() }) });

function newId(): string {
  return crypto.randomUUID();
}

function parseAnswerEvent(data: string): AnswerEvent | null {
  try {
    const value = JSON.parse(data) as { type?: unknown };
    if (
      value.type === "delta" ||
      value.type === "citation" ||
      value.type === "refusal" ||
      value.type === "done"
    )
      return value as AnswerEvent;
    return null;
  } catch {
    return null;
  }
}

export function useAssistantChat(endpoint: string, maxQuestion: number) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const patch = useCallback(
    (id: string, update: (message: AssistantMessage) => AssistantMessage) => {
      setMessages((current) =>
        current.map((message) =>
          message.role === "assistant" && message.id === id ? update(message) : message,
        ),
      );
    },
    [],
  );

  const send = useCallback(
    async (raw: string) => {
      const question = raw.trim().slice(0, maxQuestion);
      if (question === "" || controller.current !== null) return;
      const history = historyFor(messages);
      const answerId = newId();
      setMessages((current) => [
        ...current,
        { id: newId(), role: "user", text: question },
        {
          id: answerId,
          role: "assistant",
          text: "",
          citations: [],
          refusal: null,
          status: "streaming",
          error: null,
        },
      ]);
      const abort = new AbortController();
      controller.current = abort;
      setStreaming(true);
      const fail = (error: string) => {
        patch(answerId, (message) => ({ ...message, status: "error", error }));
      };
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question, history }),
          signal: abort.signal,
        });
        if (!response.ok || response.body === null) {
          const body = errorBody.safeParse(await response.json().catch(() => null));
          const retry = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
          fail(
            (body.success ? body.data.error.message : `HTTP ${String(response.status)}`) +
              (Number.isFinite(retry) ? ` Retry in ${String(Math.ceil(retry / 60))} min.` : ""),
          );
          return;
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        const parse = createSseParser();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const frame of parse(value)) {
            if (frame.event === "error") {
              fail("The answer stream failed. Try again.");
              continue;
            }
            const event = parseAnswerEvent(frame.data);
            if (event !== null) patch(answerId, (message) => applyAnswerEvent(message, event));
          }
        }
        patch(answerId, (message) =>
          message.status === "streaming" ? { ...message, status: "done" } : message,
        );
      } catch (error: unknown) {
        if (abort.signal.aborted) {
          patch(answerId, (message) => ({ ...message, status: "done", error: "Stopped." }));
        } else {
          fail(error instanceof Error ? "Could not reach Delegate." : "Unknown error.");
        }
      } finally {
        controller.current = null;
        setStreaming(false);
      }
    },
    [endpoint, maxQuestion, messages, patch],
  );

  const stop = useCallback(() => {
    controller.current?.abort();
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    setMessages([]);
  }, []);

  return { messages, streaming, send, stop, reset };
}

function AnswerBody({ message }: { message: AssistantMessage }) {
  const segments = splitAnswer(message.text, message.citations);
  return (
    <p className="text-sm leading-7 break-words whitespace-pre-wrap text-text">
      {segments.map((segment, index) =>
        segment.kind === "text" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <CitationPopover key={index} citation={segment.citation} />
        ),
      )}
      {message.status === "streaming" ? (
        <span
          aria-hidden="true"
          className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 rounded-full bg-text-muted motion-safe:animate-pulse"
        />
      ) : null}
    </p>
  );
}

function Answer({ message }: { message: AssistantMessage }) {
  const waiting = message.status === "streaming" && message.text === "" && message.refusal === null;
  return (
    <div className="flex min-w-0 animate-fade-in flex-col gap-3">
      {waiting ? (
        <p className="flex items-center gap-2 text-xs text-text-subtle">
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
          />
          Searching the site’s pages…
        </p>
      ) : null}
      {message.refusal === null ? null : (
        <div className="flex gap-2.5 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5">
          <CircleSlash className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-xs font-medium text-text">{REFUSAL_COPY[message.refusal.reason]}</p>
            <p className="text-sm text-pretty text-text-muted">{message.refusal.message}</p>
            {message.refusal.contactUrl === undefined ? null : (
              <a
                href={message.refusal.contactUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="link w-fit text-xs underline"
              >
                Contact {hostOf(message.refusal.contactUrl)}
              </a>
            )}
          </div>
        </div>
      )}
      {message.text === "" ? null : <AnswerBody message={message} />}
      {message.citations.length === 0 || message.status !== "done" ? null : (
        <ol className="flex min-w-0 animate-fade-in flex-wrap gap-1.5">
          {message.citations.map((citation) => (
            <li key={citation.index} className="min-w-0 max-w-full">
              <a
                href={citation.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="chip max-w-64"
              >
                <span className="text-text-subtle tabular">{citation.index}</span>
                <span className="min-w-0 truncate">{citation.title ?? hostOf(citation.url)}</span>
              </a>
            </li>
          ))}
        </ol>
      )}
      {message.error === null ? null : (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-danger">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          {message.error}
        </p>
      )}
      {message.status === "done" && message.servedBy !== undefined ? (
        <p className="text-2xs break-all text-text-subtle tabular">
          {message.servedBy.model} · {message.servedBy.provider}
          {message.durationMs === undefined ? "" : ` · ${(message.durationMs / 1000).toFixed(1)}s`}
        </p>
      ) : null}
    </div>
  );
}

export function AssistantChat({
  endpoint,
  assistantName,
  starterQuestions,
  maxQuestion,
  compact = false,
  listenForCommands = false,
}: {
  endpoint: string;
  assistantName: string;
  starterQuestions: readonly string[];
  maxQuestion: number;
  compact?: boolean;
  listenForCommands?: boolean;
}) {
  const { messages, streaming, send, stop, reset } = useAssistantChat(endpoint, maxQuestion);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputId = useId();

  useEffect(() => {
    const log = logRef.current;
    if (log !== null) log.scrollTop = log.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!listenForCommands) return;
    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === "agent-reset") {
        reset();
        setDraft("");
        inputRef.current?.focus();
      } else if (detail === "agent-focus") {
        inputRef.current?.focus();
      }
    };
    window.addEventListener(AGENT_COMMAND_EVENT, onCommand);
    return () => {
      window.removeEventListener(AGENT_COMMAND_EVENT, onCommand);
    };
  }, [listenForCommands, reset]);

  const submit = (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (streaming) return;
    const question = draft;
    setDraft("");
    void send(question);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-busy={streaming}
        aria-label={`Conversation with ${assistantName}`}
        className={cn(
          "relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain",
          compact ? "px-3 pt-3 pb-2" : "px-4 pt-5 pb-3 @lg:px-6",
        )}
      >
        <div
          className={cn(
            "mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col",
            compact ? "gap-4" : "gap-6",
          )}
        >
          {messages.length === 0 ? (
            <div
              className={cn(
                "flex flex-col gap-4",
                compact ? "py-2" : "my-auto items-center py-8 text-center",
              )}
            >
              <div className={cn("flex flex-col gap-1", compact ? "" : "items-center")}>
                {compact ? null : <p className="title-card">Ask {assistantName}</p>}
                <p className="max-w-md text-sm text-pretty text-text-muted">
                  Answers come only from the company’s own pages, with numbered sources. If the
                  answer is not there, the assistant says so.
                </p>
              </div>
              <ul
                className={cn("flex flex-wrap gap-1.5", compact ? "" : "justify-center")}
                aria-label="Starter questions"
              >
                {starterQuestions.map((question) => (
                  <li key={question} className="min-w-0 max-w-full">
                    <button
                      type="button"
                      onClick={() => {
                        void send(question);
                      }}
                      className="chip text-left"
                    >
                      {question}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex animate-fade-in justify-end">
                  <p className="max-w-[85%] rounded-xl bg-surface-2 px-4 py-2.5 text-sm leading-6 break-words whitespace-pre-wrap text-text">
                    {message.text}
                  </p>
                </div>
              ) : (
                <Answer key={message.id} message={message} />
              ),
            )
          )}
        </div>
      </div>

      <div className={cn(compact ? "px-3 pb-3" : "px-3 pb-3 @lg:px-6 @lg:pb-5")}>
        <form
          onSubmit={submit}
          className="mx-auto flex w-full max-w-3xl flex-col rounded-xl border border-border bg-surface shadow-xs transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15"
        >
          <label htmlFor={inputId} className="sr-only">
            Ask {assistantName}
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            value={draft}
            rows={compact ? 1 : 2}
            maxLength={maxQuestion}
            placeholder={`Ask ${assistantName}…`}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            className={cn(
              "resize-none bg-transparent text-sm leading-6 text-text outline-none placeholder:text-text-subtle",
              compact ? "px-3 pt-2.5" : "px-4 pt-3.5",
            )}
          />
          <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-2">
            <span className="min-w-0 truncate px-1 text-2xs text-text-subtle">
              {compact ? "Enter to send" : "Enter to send · Shift+Enter for a new line"}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {messages.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    inputRef.current?.focus();
                  }}
                  aria-label="New conversation"
                  title="New conversation"
                  className="btn btn-ghost btn-icon btn-sm"
                >
                  <MessageSquarePlus className="size-4" aria-hidden="true" />
                </button>
              ) : null}
              {streaming ? (
                <button
                  type="button"
                  onClick={stop}
                  aria-label="Stop answering"
                  className="btn btn-secondary btn-icon btn-sm"
                >
                  <Square className="size-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={draft.trim() === ""}
                  aria-label="Send question"
                  className="btn btn-primary btn-icon btn-sm"
                >
                  <ArrowUp className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
