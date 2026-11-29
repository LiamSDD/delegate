"use client";

import { AGENT_SPEC_LIMITS, type KnowledgeSource } from "@delegate/runtime";
import { useState } from "react";

import {
  FieldError,
  ghostButton,
  inputClass,
  quietButton,
  secondaryButton,
  textareaClass,
} from "./fields";

function describe(source: KnowledgeSource): { title: string; detail: string } {
  if (source.kind === "site")
    return {
      title: source.url,
      detail:
        "Website. Saving starts a Build-an-Agent run that indexes it; once indexed, its passages are retrieved and cited.",
    };
  if (source.kind === "assistant")
    return {
      title: `Indexed website assistant ${source.assistantId.slice(0, 8)}`,
      detail: "Passages are retrieved per message and cited.",
    };
  return { title: source.title, detail: `Note, ${String(source.body.length)} characters` };
}

export function KnowledgeEditor({
  knowledge,
  onChange,
  errors = {},
}: {
  knowledge: readonly KnowledgeSource[];
  onChange: (knowledge: KnowledgeSource[]) => void;
  errors?: Readonly<Record<string, string>>;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const sites = knowledge.filter((source) => source.kind === "site").length;
  const indexes = knowledge.filter((source) => source.kind === "assistant").length;
  const reserved = knowledge.length + Math.max(0, sites - indexes);
  const full = reserved >= AGENT_SPEC_LIMITS.knowledge;
  const siteFull = reserved + 2 > AGENT_SPEC_LIMITS.knowledge;
  return (
    <div className="flex flex-col gap-4">
      {knowledge.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-2/60 px-4 py-3 text-sm text-pretty text-text-muted">
          No knowledge yet. The agent answers from its instructions and its tools only.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
          {knowledge.map((source, index) => {
            const { title: name, detail } = describe(source);
            const error = Object.entries(errors).find(([key]) =>
              key.startsWith(`knowledge.${String(index)}`),
            )?.[1];
            return (
              <li
                key={`${source.kind}-${String(index)}`}
                className="flex flex-col gap-2 px-4 py-3 @md:flex-row @md:items-center @md:gap-4"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium text-text">{name}</span>
                  <span className="text-xs text-pretty text-text-subtle">{detail}</span>
                  <FieldError id={`knowledge-${String(index)}-error`} message={error} />
                </div>
                <button
                  type="button"
                  className={`${ghostButton} self-start @md:self-auto`}
                  onClick={() => {
                    onChange(knowledge.filter((_, other) => other !== index));
                  }}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
        <form
          className="flex min-w-0 flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = url.trim();
            if (trimmed === "" || siteFull) return;
            onChange([
              ...knowledge,
              {
                kind: "site",
                url: /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
              },
            ]);
            setUrl("");
          }}
        >
          <label htmlFor="knowledge-url" className="field-label">
            Website
          </label>
          <div className="flex min-w-0 gap-2">
            <input
              id="knowledge-url"
              className={inputClass}
              inputMode="url"
              placeholder="acme.example"
              value={url}
              disabled={siteFull}
              onChange={(event) => {
                setUrl(event.target.value);
              }}
            />
            <button
              type="submit"
              className={secondaryButton}
              disabled={siteFull || url.trim() === ""}
            >
              Add
            </button>
          </div>
        </form>
        <form
          className="flex min-w-0 flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() === "" || body.trim() === "" || full) return;
            onChange([...knowledge, { kind: "text", title: title.trim(), body }]);
            setTitle("");
            setBody("");
          }}
        >
          <label htmlFor="knowledge-title" className="field-label">
            Note
          </label>
          <input
            id="knowledge-title"
            className={inputClass}
            placeholder="Title, such as Refund policy"
            maxLength={120}
            value={title}
            disabled={full}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
          <textarea
            aria-label="Note text"
            className={textareaClass}
            maxLength={20_000}
            value={body}
            disabled={full}
            onChange={(event) => {
              setBody(event.target.value);
            }}
          />
          <button
            type="submit"
            className={`${quietButton} mt-0.5 self-start`}
            disabled={full || title.trim() === "" || body.trim() === ""}
          >
            Add note
          </button>
        </form>
      </div>
      {full ? (
        <p className="field-hint">
          {`An agent holds up to ${String(AGENT_SPEC_LIMITS.knowledge)} knowledge sources.`}
        </p>
      ) : siteFull ? (
        <p className="field-hint">
          {`A website takes two of the ${String(AGENT_SPEC_LIMITS.knowledge)} knowledge slots: its address and its index. There is room for a note, or import single pages and files in the Knowledge tab.`}
        </p>
      ) : null}
    </div>
  );
}
