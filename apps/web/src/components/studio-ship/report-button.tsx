"use client";

import { REPORT_REASONS, STUDIO_API, type ReportReason } from "@delegate/studio";
import { Flag } from "lucide-react";
import { useId, useState } from "react";

import { REPORT_REASON_LABELS } from "@/lib/studio-ship/labels";
import { cn } from "@/lib/utils";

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
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-sm text-text hover:bg-surface-2"
      >
        <Flag className="size-3.5" aria-hidden="true" />
        Report
      </button>
    );

  if (phase.kind === "sent")
    return (
      <p role="status" className="max-w-sm text-sm text-text-muted">
        {phase.message}
      </p>
    );

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="flex w-full flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:w-80"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <p id={`${id}-title`} className="text-sm font-medium">
        {title}
      </p>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="sr-only">Reason</legend>
        {REPORT_REASONS.map((value) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name={`${id}-reason`}
              value={value}
              checked={reason === value}
              onChange={() => {
                setReason(value);
              }}
              className="mt-1"
            />
            <span>{REPORT_REASON_LABELS[value]}</span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-text-muted">What did you see? (optional)</span>
        <textarea
          value={note}
          maxLength={500}
          rows={2}
          onChange={(event) => {
            setNote(event.target.value);
          }}
          className="rounded-md border border-border bg-bg px-2 py-1.5 text-sm"
        />
      </label>
      {phase.kind === "error" ? (
        <p role="alert" className="text-sm text-danger">
          {phase.message}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setPhase({ kind: "closed" });
          }}
          className="h-8 rounded-md px-3 text-sm text-text-muted hover:bg-surface-2"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={phase.kind === "sending"}
          className={cn(
            "h-8 rounded-md bg-text px-3 text-sm font-medium text-bg hover:bg-text/90",
            phase.kind === "sending" && "opacity-60",
          )}
        >
          {phase.kind === "sending" ? "Sending…" : "Send report"}
        </button>
      </div>
    </form>
  );
}
