"use client";

import { AGENT_SPEC_LIMITS, type KnowledgeSource } from "@delegate/runtime";
import { useState } from "react";

import { FieldError, inputClass, quietButton, textareaClass } from "./fields";

function describe(source: KnowledgeSource): { title: string; detail: string } {
  if (source.kind === "site")
    return {
      title: source.url,
      detail:
        "Website. Saving starts a Build-an-Agent run that indexes it, unless the agent already has an indexed website.",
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
  const full = knowledge.length >= AGENT_SPEC_LIMITS.knowledge;
  return (
    <div className="flex flex-col gap-6">
      {knowledge.length === 0 ? (
        <p className="text-sm text-text-muted">
          No knowledge yet. The agent answers from its instructions and its tools only.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {knowledge.map((source, index) => {
            const { title: name, detail } = describe(source);
            const error = Object.entries(errors).find(([key]) =>
              key.startsWith(`knowledge.${String(index)}`),
            )?.[1];
            return (
              <li
                key={`${source.kind}-${String(index)}`}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm text-text">{name}</span>
                  <span className="text-xs text-text-subtle">{detail}</span>
                  <FieldError id={`knowledge-${String(index)}-error`} message={error} />
                </div>
                <button
                  type="button"
                  className={quietButton}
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
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = url.trim();
            if (trimmed === "" || full) return;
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
          <label htmlFor="knowledge-url" className="text-sm text-text">
            Website
          </label>
          <div className="flex gap-2">
            <input
              id="knowledge-url"
              className={inputClass}
              inputMode="url"
              placeholder="acme.example"
              value={url}
              disabled={full}
              onChange={(event) => {
                setUrl(event.target.value);
              }}
            />
            <button type="submit" className={quietButton} disabled={full || url.trim() === ""}>
              Add
            </button>
          </div>
        </form>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() === "" || body.trim() === "" || full) return;
            onChange([...knowledge, { kind: "text", title: title.trim(), body }]);
            setTitle("");
            setBody("");
          }}
        >
          <label htmlFor="knowledge-title" className="text-sm text-text">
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
            className={`${quietButton} self-start`}
            disabled={full || title.trim() === "" || body.trim() === ""}
          >
            Add note
          </button>
        </form>
      </div>
      {full ? (
        <p className="text-xs text-text-subtle">
          {`An agent holds up to ${String(AGENT_SPEC_LIMITS.knowledge)} knowledge sources.`}
        </p>
      ) : null}
    </div>
  );
}
