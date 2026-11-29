"use client";

import { REPORT_REASONS, STUDIO_API, type ReportReason } from "@delegate/studio";
import { useId, useState } from "react";

import { REPORT_REASON_LABELS } from "@/lib/studio-ship/labels";

type Phase =
  | { kind: "closed" }
  | { kind: "open" }
  | { kind: "sending" }
  | { kind: "sent"; message: string }
  | { kind: "error"; message: string };

async function readMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string; error?: { message?: string } };
    return body.message ?? body.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

type ReportTarget = { slug: string } | { endpoint: string; title: string; initiallyOpen: boolean };

export function ReportButton(target: ReportTarget) {
  const endpoint = "slug" in target ? STUDIO_API.report(target.slug) : target.endpoint;
  const title = "slug" in target ? "Report this page" : target.title;
  const [phase, setPhase] = useState<Phase>(
    "slug" in target || !target.initiallyOpen ? { kind: "closed" } : { kind: "open" },
  );
  const [reason, setReason] = useState<ReportReason>("phishing");
  const [note, setNote] = useState("");
  const id = useId();

  const send = async () => {
    setPhase({ kind: "sending" });
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason, ...(note.trim() === "" ? {} : { note: note.trim() }) }),
      });
      const message = await readMessage(response, "The report could not be sent.");
      setPhase(response.ok ? { kind: "sent", message } : { kind: "error", message });
    } catch {
      setPhase({ kind: "error", message: "The report could not be sent. Check your connection." });
    }
  };

  if (phase.kind === "closed")
    return (
      <button
        type="button"
        onClick={() => {
          setPhase({ kind: "open" });
        }}
        className="btn btn-secondary btn-sm"
      >
        Report
      </button>
    );

  if (phase.kind === "sent")
    return (
      <p role="status" className="max-w-sm animate-fade-in text-sm text-text-muted">
        {phase.message}
      </p>
    );

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="card flex w-full min-w-0 animate-pop-in flex-col gap-4 p-4 sm:w-80"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <p id={`${id}-title`} className="title-card">
        {title}
      </p>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="sr-only">Reason</legend>
        {REPORT_REASONS.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2 text-sm text-text transition-colors hover:bg-surface-2 has-checked:border-border-strong has-checked:bg-surface-2"
          >
            <input
              type="radio"
              name={`${id}-reason`}
              value={value}
              checked={reason === value}
              onChange={() => {
                setReason(value);
              }}
              className="mt-0.5 size-4 shrink-0 accent-accent"
            />
            <span className="min-w-0 text-pretty">{REPORT_REASON_LABELS[value]}</span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1.5">
        <span className="field-label">What did you see? (optional)</span>
        <textarea
          value={note}
          maxLength={500}
          rows={2}
          onChange={(event) => {
            setNote(event.target.value);
          }}
          className="field field-area"
        />
      </label>
      {phase.kind === "error" ? (
        <p
          role="alert"
          className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
        >
          {phase.message}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setPhase({ kind: "closed" });
          }}
          className="btn btn-ghost btn-sm"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={phase.kind === "sending"}
          className="btn btn-primary btn-sm"
        >
          {phase.kind === "sending" ? "Sending…" : "Send report"}
        </button>
      </div>
    </form>
  );
}
