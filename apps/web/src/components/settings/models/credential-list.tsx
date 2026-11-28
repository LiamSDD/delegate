"use client";

import { useState } from "react";

import { providerDisplayName } from "@/lib/fallback-copy";
import { checkMessage, type CheckLike } from "@/lib/models-settings";

import { quietButton, send, toneClass } from "./shared";

export interface CredentialRow {
  id: string;
  providerId: string;
  label: string;
  keyTail: string;
  expiresAt: string | null;
  lastStatus: CheckLike["status"] | null;
}

const STATUS_TEXT: Record<CheckLike["status"], string> = {
  valid: "works",
  invalid: "rejected",
  no_credit: "no credit",
  needs_field: "missing a field",
  unreachable: "not reached",
};

export function CredentialList({
  credentials,
  onChanged,
  emptyText = "No keys saved yet. Every run uses the free models until you add one.",
}: {
  credentials: readonly CredentialRow[];
  onChanged: () => void;
  emptyText?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<
    Record<string, { tone: "ok" | "warn" | "error"; text: string }>
  >({});

  if (credentials.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-text-muted">
        {emptyText}
      </p>
    );

  async function act(id: string, action: "test" | "delete") {
    setBusy(id);
    try {
      if (action === "delete") {
        await send(`/api/settings/models/${id}`, "DELETE");
        onChanged();
      } else {
        const { check } = await send<{ check: CheckLike }>(
          `/api/settings/models/${id}/test`,
          "POST",
        );
        setNotes({ ...notes, [id]: checkMessage(check) });
        onChanged();
      }
    } catch (failure) {
      setNotes({
        ...notes,
        [id]: { tone: "error", text: failure instanceof Error ? failure.message : "That failed." },
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="flex flex-col rounded-xl border border-border bg-surface">
      {credentials.map((credential) => (
        <li
          key={credential.id}
          className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="truncate text-sm text-text">
                {credential.label}{" "}
                <span className="font-mono text-2xs text-text-subtle">…{credential.keyTail}</span>
              </p>
              <p className="font-mono text-2xs text-text-subtle">
                {providerDisplayName(credential.providerId)}
                {credential.lastStatus === null ? null : ` · ${STATUS_TEXT[credential.lastStatus]}`}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={quietButton}
                disabled={busy === credential.id}
                onClick={() => {
                  void act(credential.id, "test");
                }}
              >
                Test
              </button>
              <button
                type="button"
                className={quietButton}
                disabled={busy === credential.id}
                onClick={() => {
                  void act(credential.id, "delete");
                }}
              >
                Delete
              </button>
            </div>
          </div>
          {notes[credential.id] === undefined ? null : (
            <p
              role="status"
              className={`rounded-md border px-3 py-2 text-xs ${toneClass[notes[credential.id]?.tone ?? "ok"]}`}
            >
              {notes[credential.id]?.text}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
