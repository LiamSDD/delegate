"use client";

import { CODE_STEP_IDS, CODE_LIMITS } from "@delegate/studio";
import { ArrowUp, ExternalLink, RotateCcw, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, type KeyboardEvent, type RefObject } from "react";

import { useRunStream } from "@/components/run/use-run-stream";
import { relativeTime } from "@/lib/studio/labels";
import { codeThreadEntry, type CodeThreadEntry } from "@/lib/studio-code/thread";
import {
  CODE_STEP_LABELS,
  stepStatus,
  stubPaths,
  turnStatus,
  turnSummary,
} from "@/lib/studio-code/thread-view";
import { cn } from "@/lib/utils";

import {
  AssistantMessage,
  InlineError,
  MessageAction,
  StepLine,
  UserMessage,
  WorkBlock,
} from "../studio/chat/messages";

const SOURCE_LABEL = {
  model: "model",
  default: "stub",
  template: "template",
  user: "you",
} as const;

export function CodeTurn({
  entry,
  now,
  onRetry,
  live = false,
}: {
  entry: CodeThreadEntry;
  now: number;
  onRetry?: (request: string) => void;
  live?: boolean;
}) {
  const status = turnStatus(entry);
  const stubs = stubPaths(entry);
  const time = relativeTime(entry.createdAt, now);
  return (
    <li className="flex min-w-0 flex-col gap-3">
      {entry.request === "" ? null : (
        <UserMessage text={entry.request} time={time} timeTitle={entry.createdAt} />
      )}
      <AssistantMessage
        busy={!entry.finished}
        meta={`${entry.mode === "create" ? "First build" : "Change"} · ${time}`}
        actions={
          <>
            <Link
              href={`/runs/${entry.runId}`}
              className="btn btn-ghost btn-xs gap-1 text-text-subtle hover:text-text"
            >
              Run details
              <ExternalLink className="size-3" aria-hidden="true" />
            </Link>
            {entry.finished && onRetry !== undefined && status !== "done" ? (
              <MessageAction
                label="Ask again"
                onClick={() => {
                  onRetry(entry.request);
                }}
              >
                <RotateCcw aria-hidden="true" />
              </MessageAction>
            ) : null}
          </>
        }
      >
        <WorkBlock
          status={status}
          summary={turnSummary(entry)}
          defaultOpen={live || !entry.finished}
        >
          <ul className="flex min-w-0 flex-col">
            {CODE_STEP_IDS.map((id) => (
              <StepLine key={id} status={stepStatus(entry.steps[id])}>
                {CODE_STEP_LABELS[id]}
              </StepLine>
            ))}
          </ul>
          {entry.files.length === 0 ? null : (
            <ul aria-label="Files written" className="flex min-w-0 flex-wrap gap-1 pt-1">
              {entry.files.map((file) => (
                <li
                  key={file.path}
                  className={cn(
                    "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border px-1.5 text-2xs",
                    file.source === "default"
                      ? "border-warning/30 bg-warning-soft text-text"
                      : "border-border bg-surface-2 text-text-muted",
                  )}
                >
                  <span className="truncate font-mono">{file.path}</span>
                  <span className="shrink-0 text-text-subtle">{SOURCE_LABEL[file.source]}</span>
                </li>
              ))}
            </ul>
          )}
        </WorkBlock>
        {entry.notes.map((note) => (
          <p key={note} className="text-sm text-text-muted text-pretty">
            {note}
          </p>
        ))}
        {entry.finished && entry.failure !== null ? (
          <InlineError
            title={
              entry.failure.code === "cancelled"
                ? "Stopped"
                : entry.version === null
                  ? "No new version"
                  : "The build stopped"
            }
            tone={entry.failure.code === "cancelled" ? "neutral" : "danger"}
            details={entry.summary}
            {...(onRetry === undefined || entry.request === ""
              ? {}
              : {
                  actions: (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        onRetry(entry.request);
                      }}
                    >
                      Try again
                    </button>
                  ),
                })}
          >
            {entry.failure.code === "cancelled"
              ? "You stopped this build. No version was saved from it."
              : entry.failure.message}
          </InlineError>
        ) : entry.finished && stubs.length > 0 ? (
          <InlineError title="Some files are code stubs" tone="neutral">
            No model wrote {stubs.length === 1 ? "this file" : "these files"}:{" "}
            <span className="font-mono text-xs">{stubs.join(", ")}</span>. Ask for{" "}
            {stubs.length === 1 ? "it" : "them"} again to fill {stubs.length === 1 ? "it" : "them"}{" "}
            in.
          </InlineError>
        ) : null}
      </AssistantMessage>
    </li>
  );
}

export function LiveCodeTurn({
  entry,
  now,
  onFinished,
}: {
  entry: CodeThreadEntry;
  now: number;
  onFinished: () => void;
}) {
  const { events } = useRunStream(entry.runId);
  const live = useMemo(
    () =>
      events.length === 0
        ? entry
        : codeThreadEntry(
            {
              runId: entry.runId,
              input:
                entry.mode === "create"
                  ? { mode: "create", brief: entry.request }
                  : { mode: "change", request: entry.request },
              createdAt: entry.createdAt,
            },
            events,
          ),
    [entry, events],
  );
  const finished = live.finished;
  const reported = useRef(false);
  useEffect(() => {
    if (!finished || reported.current) return;
    reported.current = true;
    onFinished();
  }, [finished, onFinished]);
  return <CodeTurn entry={live} now={now} live />;
}

export function CodeComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  sending,
  stopping,
  reason,
  hint,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  sending: boolean;
  stopping: boolean;
  reason: string | null;
  hint: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  const hintId = useId();
  const blocked = reason !== null || value.trim().length === 0 || sending;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && running) {
      event.preventDefault();
      onStop();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!blocked && !running) onSubmit();
  };
  return (
    <form
      className="@container flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!blocked && !running) onSubmit();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Ask for a change
      </label>
      <div className="flex flex-col rounded-2xl border border-border bg-surface shadow-xs transition-[border-color,box-shadow] duration-200 focus-within:border-border-strong focus-within:shadow-sm">
        <textarea
          id={id}
          ref={inputRef}
          value={value}
          rows={2}
          maxLength={CODE_LIMITS.changeRequestChars}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
          aria-describedby={hintId}
          placeholder="Ask for a change to the code"
          className="block max-h-60 min-h-14 w-full resize-none overflow-y-auto bg-transparent px-3.5 pt-3 pb-1 text-sm leading-6 text-text outline-none field-sizing-content placeholder:text-text-subtle"
        />
        <div className="flex min-w-0 items-center gap-1 px-2 pt-1 pb-2">
          <span className="min-w-0 truncate px-1.5 text-xs text-text-subtle tabular">
            {value.length}/{CODE_LIMITS.changeRequestChars}
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            {running ? (
              <button
                type="button"
                onClick={onStop}
                disabled={stopping}
                aria-label="Stop the build"
                title="Stop the build (Esc)"
                className="inline-flex size-8 shrink-0 animate-pop-in items-center justify-center rounded-full bg-ink text-ink-fg transition-opacity duration-150 hover:opacity-85 disabled:opacity-50"
              >
                <Square className="size-3 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="Send"
                aria-disabled={blocked}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-ink-fg transition-[opacity,transform,background-color] duration-150 hover:opacity-85 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:bg-surface-3 aria-disabled:text-text-subtle aria-disabled:hover:opacity-100 aria-disabled:active:scale-100"
              >
                {sending ? (
                  <span
                    className="size-3.5 rounded-full border-[1.5px] border-current/30 border-t-current motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <ArrowUp className="size-4" strokeWidth={2.25} aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
      <p id={hintId} className="px-2 text-xs text-text-subtle text-pretty">
        {reason ?? hint}
      </p>
    </form>
  );
}
