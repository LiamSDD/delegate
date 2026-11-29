"use client";

import { ENHANCE_LIMITS } from "@delegate/studio";
import { useCallback, useId, useRef, useState } from "react";

import type { StudioClient } from "@/lib/studio/api-client";
import { cn } from "@/lib/utils";

import { InlineError } from "./chat/messages";

export type ImproveState =
  | { kind: "idle" }
  | { kind: "loading"; original: string }
  | { kind: "ready"; original: string; text: string; notes: readonly string[] }
  | { kind: "error"; original: string; message: string };

export interface ImprovePrompt {
  state: ImproveState;
  improve: (text: string) => void;
  edit: (text: string) => void;
  dismiss: () => void;
}

export function useImprovePrompt(client: StudioClient, projectId?: string): ImprovePrompt {
  const [state, setState] = useState<ImproveState>({ kind: "idle" });
  const ticket = useRef(0);
  const improve = useCallback(
    (text: string) => {
      const original = text.trim();
      if (original.length < 3) return;
      ticket.current += 1;
      const mine = ticket.current;
      setState({ kind: "loading", original });
      void client.enhance(original, projectId).then((result) => {
        if (mine !== ticket.current) return;
        setState(
          result.ok
            ? { kind: "ready", original, text: result.data.text, notes: result.data.notes }
            : { kind: "error", original, message: result.error.message },
        );
      });
    },
    [client, projectId],
  );
  const edit = useCallback((text: string) => {
    setState((current) => (current.kind === "ready" ? { ...current, text } : current));
  }, []);
  const dismiss = useCallback(() => {
    ticket.current += 1;
    setState({ kind: "idle" });
  }, []);
  return { state, improve, edit, dismiss };
}

export function ImproveButton({
  value,
  state,
  onImprove,
  disabled = false,
  className,
}: {
  value: string;
  state: ImproveState;
  onImprove: (text: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const ready = value.trim().length >= 3 && !disabled && state.kind !== "loading";
  return (
    <button
      type="button"
      aria-disabled={!ready}
      onClick={() => {
        if (ready) onImprove(value);
      }}
      title="Rewrite this request into a clearer brief you can review before sending"
      className={cn(
        "btn btn-ghost btn-xs h-8 px-2 text-text-muted hover:text-text aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:text-text-muted",
        className,
      )}
    >
      {state.kind === "loading" ? "Improving…" : "Improve"}
    </button>
  );
}

export function ImproveSuggestion({
  prompt,
  onUse,
}: {
  prompt: ImprovePrompt;
  onUse: (text: string) => void;
}) {
  const id = useId();
  const notesId = useId();
  const { state } = prompt;
  if (state.kind === "idle") return null;
  if (state.kind === "loading")
    return (
      <div
        aria-busy="true"
        aria-live="polite"
        className="flex animate-fade-in flex-col gap-2 rounded-2xl border border-border bg-surface px-3.5 py-3"
      >
        <p className="text-xs text-text-muted">Rewriting your request into a clearer brief…</p>
        <span className="skeleton h-3 w-full" />
        <span className="skeleton h-3 w-4/5" />
        <span className="skeleton h-3 w-2/3" />
      </div>
    );
  if (state.kind === "error")
    return (
      <InlineError
        tone="neutral"
        title="No suggestion this time"
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                prompt.improve(state.original);
              }}
            >
              Try again
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={prompt.dismiss}>
              Dismiss
            </button>
          </>
        }
      >
        {state.message} Your request is unchanged.
      </InlineError>
    );
  return (
    <div
      role="region"
      aria-label="Suggested rewrite"
      className="flex animate-fade-in flex-col gap-2.5 rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <label htmlFor={id} className="text-sm font-medium text-text">
          Suggested rewrite
        </label>
        <span className="text-xs text-text-subtle">Edit it, then use it or keep yours</span>
      </div>
      <textarea
        id={id}
        value={state.text}
        maxLength={ENHANCE_LIMITS.outputChars}
        rows={4}
        aria-describedby={state.notes.length === 0 ? undefined : notesId}
        onChange={(event) => {
          prompt.edit(event.target.value);
        }}
        className="field field-area max-h-72 min-h-24 text-sm leading-6 field-sizing-content"
      />
      {state.notes.length === 0 ? null : (
        <ul id={notesId} className="flex flex-col gap-0.5 text-xs text-text-muted">
          {state.notes.map((note) => (
            <li key={note} className="flex gap-1.5">
              <span aria-hidden="true" className="text-text-subtle">
                –
              </span>
              {note}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={state.text.trim().length < 3}
          onClick={() => {
            onUse(state.text.trim());
            prompt.dismiss();
          }}
        >
          Use this
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={prompt.dismiss}>
          Keep mine
        </button>
      </div>
    </div>
  );
}
