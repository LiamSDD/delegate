"use client";

import { TONES, type AiFeature } from "@delegate/studio";
import { useId, useState } from "react";

import { cn } from "@/lib/utils";

import {
  DRAFT_PURPOSES,
  draftToFeature,
  EMPTY_DRAFT,
  FEATURE_KINDS,
  INPUT_LIMITS,
  KIND_COPY,
  LENGTH_COPY,
  PURPOSE_COPY,
  SUMMARY_LENGTHS,
  type FeatureDraft,
} from "./feature-draft";
import { buttonClass, fieldClass, primaryClass } from "./ui";

export function FeatureForm({
  existing,
  pending,
  onSubmit,
  onCancel,
}: {
  existing: readonly AiFeature[];
  pending: boolean;
  onSubmit: (feature: AiFeature) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<FeatureDraft>(EMPTY_DRAFT);
  const [issues, setIssues] = useState<string[]>([]);
  const set = <K extends keyof FeatureDraft>(key: K, value: FeatureDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3"
      aria-label="Declare an AI feature"
      onSubmit={(event) => {
        event.preventDefault();
        const result = draftToFeature(draft, existing);
        if (!result.ok) {
          setIssues(result.issues);
          return;
        }
        setIssues([]);
        onSubmit(result.feature);
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-text-muted">Kind</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {FEATURE_KINDS.map((kind) => (
            <label
              key={kind}
              className={cn(
                "flex cursor-pointer flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors",
                draft.kind === kind
                  ? "border-accent bg-accent-soft"
                  : "border-border bg-surface hover:border-border-strong",
              )}
            >
              <input
                type="radio"
                name={`${id}-kind`}
                value={kind}
                checked={draft.kind === kind}
                onChange={() => {
                  set("kind", kind);
                }}
                className="sr-only"
              />
              <span className="text-sm font-medium text-text">{KIND_COPY[kind].title}</span>
              <span className="text-2xs text-text-muted">{KIND_COPY[kind].body}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Name visitors see
        <input
          className={fieldClass}
          value={draft.label}
          maxLength={60}
          placeholder="Summarise a review"
          onChange={(event) => {
            set("label", event.target.value);
          }}
        />
      </label>

      {draft.kind === "summarise" ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          Length
          <select
            className={fieldClass}
            value={draft.length}
            onChange={(event) => {
              set("length", event.target.value as FeatureDraft["length"]);
            }}
          >
            {SUMMARY_LENGTHS.map((length) => (
              <option key={length} value={length}>
                {LENGTH_COPY[length]}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {draft.kind === "classify" ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          Labels, separated by commas (2 to 8)
          <input
            className={fieldClass}
            value={draft.labels}
            placeholder="Booking, Question, Complaint"
            onChange={(event) => {
              set("labels", event.target.value);
            }}
          />
        </label>
      ) : null}

      {draft.kind === "draft" ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Purpose
            <select
              className={fieldClass}
              value={draft.purpose}
              onChange={(event) => {
                set("purpose", event.target.value as FeatureDraft["purpose"]);
              }}
            >
              {DRAFT_PURPOSES.map((purpose) => (
                <option key={purpose} value={purpose}>
                  {PURPOSE_COPY[purpose]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Tone
            <select
              className={fieldClass}
              value={draft.tone}
              onChange={(event) => {
                set("tone", event.target.value as FeatureDraft["tone"]);
              }}
            >
              {TONES.map((tone) => (
                <option key={tone} value={tone}>
                  {tone.charAt(0).toUpperCase() + tone.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {draft.kind === "extract" ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          Fields to copy out, separated by commas (1 to 8)
          <input
            className={fieldClass}
            value={draft.fields}
            placeholder="Dog name, Date, Phone"
            onChange={(event) => {
              set("fields", event.target.value);
            }}
          />
        </label>
      ) : null}

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        Longest input a visitor may send
        <select
          className={fieldClass}
          value={draft.inputMaxChars}
          onChange={(event) => {
            set("inputMaxChars", Number(event.target.value));
          }}
        >
          {INPUT_LIMITS.map((limit) => (
            <option key={limit} value={limit}>
              {limit.toLocaleString("en")} characters
            </option>
          ))}
        </select>
      </label>

      <p className="text-2xs text-text-subtle text-pretty">
        Delegate writes the instructions; a visitor&apos;s text is passed to the model as data and
        the answer is checked against these settings before anyone sees it.
      </p>

      {issues.length === 0 ? null : (
        <ul role="alert" className="flex flex-col gap-0.5 text-xs text-danger">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className={primaryClass} disabled={pending}>
          {pending ? "Saving…" : "Add feature"}
        </button>
      </div>
    </form>
  );
}
