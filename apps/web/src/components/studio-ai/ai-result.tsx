"use client";

import {
  STUDIO_COPY,
  type AiCitation,
  type AiGatewayResponse,
  type AiOutput,
} from "@delegate/studio";
import { Quote } from "lucide-react";

import { answerParts, retryLabel } from "./client";
import { Notice, quietClass } from "./ui";

export interface BlockRef {
  pageId: string;
  blockId: string;
}

function Citations({
  citations,
  onHighlight,
}: {
  citations: readonly AiCitation[];
  onHighlight?: (ref: BlockRef) => void;
}) {
  return (
    <ol className="flex flex-col gap-2" aria-label="Sources on this site">
      {citations.map((citation, index) => (
        <li
          key={`${citation.pageId}/${citation.blockId}/${String(index)}`}
          id={`ai-citation-${String(index + 1)}`}
          className="flex gap-2.5 rounded-md border border-border bg-surface px-2.5 py-2"
        >
          <span className="mt-0.5 font-mono text-2xs text-text-subtle tabular">{index + 1}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-xs font-medium text-text">{citation.title}</p>
            <blockquote className="flex gap-1.5 text-xs text-text-muted text-pretty">
              <Quote className="mt-0.5 size-3 shrink-0 text-text-subtle" aria-hidden="true" />
              <span>{citation.quote}</span>
            </blockquote>
            {onHighlight === undefined ? null : (
              <button
                type="button"
                className={`${quietClass} self-start`}
                onClick={() => {
                  onHighlight({ pageId: citation.pageId, blockId: citation.blockId });
                }}
              >
                Show on the page
              </button>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Answer({
  output,
  onHighlight,
}: {
  output: Extract<AiOutput, { kind: "answer" }>;
  onHighlight?: (ref: BlockRef) => void;
}) {
  if (output.refused)
    return (
      <Notice tone="neutral" title="Not on these pages">
        {output.text}
      </Notice>
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text text-pretty">
        {answerParts(output.text).map((part, index) =>
          part.citation === undefined ? (
            <span key={index}>{part.text}</span>
          ) : (
            <a
              key={index}
              href={`#ai-citation-${String(part.citation)}`}
              className="mx-0.5 align-super font-mono text-2xs text-accent hover:underline"
              aria-label={`Source ${String(part.citation)}`}
              onClick={(event) => {
                const citation = output.citations[(part.citation ?? 0) - 1];
                if (citation === undefined || onHighlight === undefined) return;
                event.preventDefault();
                onHighlight({ pageId: citation.pageId, blockId: citation.blockId });
              }}
            >
              {part.citation}
            </a>
          ),
        )}
      </p>
      <Citations
        citations={output.citations}
        {...(onHighlight === undefined ? {} : { onHighlight })}
      />
    </div>
  );
}

function Output({ output }: { output: Exclude<AiOutput, { kind: "answer" }> }) {
  switch (output.kind) {
    case "summarise":
    case "draft":
      return <p className="text-sm whitespace-pre-line text-text text-pretty">{output.text}</p>;
    case "classify":
      return (
        <p className="flex flex-wrap items-center gap-2 text-sm text-text">
          <span className="rounded-full border border-border bg-surface-2 px-2 py-0.5 font-medium">
            {output.label}
          </span>
          <span className="text-xs text-text-muted">{output.confidence} confidence</span>
        </p>
      );
    case "extract":
      return (
        <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {Object.entries(output.fields).map(([field, value]) => (
            <div key={field} className="contents">
              <dt className="font-mono text-xs text-text-subtle">{field}</dt>
              <dd className={value === null ? "text-text-subtle" : "text-text"}>
                {value ?? "Not in the text"}
              </dd>
            </div>
          ))}
        </dl>
      );
  }
}

export function AiResult({
  result,
  onHighlight,
}: {
  result: AiGatewayResponse;
  onHighlight?: (ref: BlockRef) => void;
}) {
  if (!result.ok) {
    const retry = retryLabel(result.error.retryAfterSeconds);
    switch (result.error.code) {
      case "at_capacity":
        return (
          <Notice tone="warning" title="AI is at capacity">
            {STUDIO_COPY.aiAtCapacity} {retry}
          </Notice>
        );
      case "quota_exhausted":
        return (
          <Notice tone="warning" title="Allowance used">
            {result.error.message} {retry}
          </Notice>
        );
      case "not_available":
        return (
          <Notice tone="neutral" title="AI is switched off">
            {result.error.message}
          </Notice>
        );
      default:
        return (
          <Notice tone="danger" title="No answer">
            {result.error.message}
          </Notice>
        );
    }
  }
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      {result.output.kind === "answer" ? (
        <Answer output={result.output} {...(onHighlight === undefined ? {} : { onHighlight })} />
      ) : (
        <Output output={result.output} />
      )}
      <p className="font-mono text-2xs text-text-subtle">
        {result.servedBy.provider === "code"
          ? "Answered by code: no model was asked."
          : `Written by ${result.servedBy.model} via ${result.servedBy.provider}.`}{" "}
        {result.remainingToday.toLocaleString("en")} calls left today.
      </p>
    </div>
  );
}
