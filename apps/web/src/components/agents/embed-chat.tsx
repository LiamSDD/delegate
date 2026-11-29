"use client";

import { X } from "lucide-react";

import { EMBED_CLOSE_MESSAGE } from "@/lib/agents/embed";
import { hostOf } from "@/lib/runs/build-agent";

import { AssistantChat } from "./assistant-chat";

export function EmbedChat({
  assistantId,
  name,
  host,
  starterQuestions,
  maxQuestion,
  widget,
}: {
  assistantId: string;
  name: string;
  host: string;
  starterQuestions: readonly string[];
  maxQuestion: number;
  widget: boolean;
}) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-xs font-medium text-text ring-1 ring-border ring-inset"
        >
          {name.trim().slice(0, 2).toUpperCase() || "A"}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="title-card truncate">{name}</h1>
          <p className="truncate text-2xs text-text-subtle">Answers from {hostOf(host)} · cited</p>
        </div>
        {widget ? (
          <button
            type="button"
            aria-label="Close assistant"
            onClick={() => {
              window.parent.postMessage({ type: EMBED_CLOSE_MESSAGE }, "*");
            }}
            className="btn btn-ghost btn-icon btn-sm"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </header>
      <AssistantChat
        endpoint={`/api/embed/${assistantId}/chat`}
        assistantName={name}
        starterQuestions={starterQuestions}
        maxQuestion={maxQuestion}
        compact
      />
      <p className="border-t border-border px-4 py-2 text-center text-2xs text-text-subtle">
        Powered by Delegate · may be wrong; check the sources
      </p>
    </div>
  );
}
