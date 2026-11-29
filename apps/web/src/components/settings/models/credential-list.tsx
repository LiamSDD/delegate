"use client";

import { useState } from "react";

import { providerDisplayName } from "@/lib/fallback-copy";
import { checkMessage, CREDENTIAL_STATUS_TEXT, type CheckLike } from "@/lib/models-settings";

import { SettingsBody, SettingsEmpty, settingsList, settingsRow } from "../section";

import { quietButton, send, toneClass } from "./shared";

export interface CredentialRow {
  id: string;
  providerId: string;
  label: string;
  keyTail: string;
  expiresAt: string | null;
  lastStatus: CheckLike["status"] | null;
}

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
      <SettingsBody>
        <SettingsEmpty>{emptyText}</SettingsEmpty>
      </SettingsBody>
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
    <ul className={`stagger ${settingsList}`}>
      {credentials.map((credential) => {
        const note = notes[credential.id];
        return (
          <li key={credential.id} className={settingsRow}>
            <div className="flex min-w-0 flex-col gap-2 @md:flex-row @md:items-center @md:justify-between @md:gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate text-sm font-medium text-text">
                    {credential.label}
                  </p>
                  <code className="rounded-xs bg-surface-2 px-1.5 py-0.5 font-mono text-2xs text-text-muted">
                    …{credential.keyTail}
                  </code>
                </div>
                <p className="text-xs text-text-subtle">
                  {providerDisplayName(credential.providerId)}
                  {credential.lastStatus === null
                    ? null
                    : ` · ${CREDENTIAL_STATUS_TEXT[credential.lastStatus]}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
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
                  className="btn btn-danger-ghost btn-sm"
                  disabled={busy === credential.id}
                  onClick={() => {
                    void act(credential.id, "delete");
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
            {note === undefined ? null : (
              <p
                role="status"
                className={`animate-fade-in rounded-lg border px-3 py-2 text-xs ${toneClass[note.tone]}`}
              >
                {note.text}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
