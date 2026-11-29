"use client";

import Link from "next/link";
import { type SyntheticEvent, useId, useState } from "react";
import { z } from "zod";

import { postJson, readError } from "@/components/control/http";

import { callout, SettingsBody, SettingsFooter } from "./section";

const receiptSchema = z.object({
  deleted: z.literal(true),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});

const COUNT_LABEL: Record<string, readonly [one: string, many: string]> = {
  runs: ["run", "runs"],
  events: ["run event", "run events"],
  artifacts: ["artifact", "artifacts"],
  approvals: ["approval request", "approval requests"],
  assistants: ["assistant", "assistants"],
  documents: ["document", "documents"],
  memories: ["memory", "memories"],
  playbooks: ["workspace playbook", "workspace playbooks"],
  policies: ["workspace policy", "workspace policies"],
  connectors: ["MCP connector", "MCP connectors"],
  githubInstallations: ["GitHub installation", "GitHub installations"],
  apiTokens: ["API token", "API tokens"],
  settings: ["settings record", "settings records"],
  auditEntries: ["earlier audit entry", "earlier audit entries"],
};

export function removedLabel(name: string, count: number): string {
  const label = COUNT_LABEL[name];
  return label === undefined ? name : label[count === 1 ? 0 : 1];
}

export function normaliseConfirmation(typed: string): string {
  return typed.trim().replace(/\s+/g, " ").toLowerCase();
}

export function DeleteDataForm({ phrase, disabled }: { phrase: string; disabled: boolean }) {
  const inputId = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Record<string, number> | null>(null);
  const confirmed = normaliseConfirmation(typed) === phrase;

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      const response = await postJson("/settings/data/delete", { confirm: typed });
      if (response.ok) {
        const parsed = receiptSchema.safeParse(await response.json().catch(() => null));
        setReceipt(parsed.success ? parsed.data.counts : {});
      } else setError(await readError(response));
    } catch {
      setError(
        "Could not reach the server. Nothing is known to have been deleted; reload to check.",
      );
    }
    setBusy(false);
  };

  if (receipt !== null) {
    const removed = Object.entries(receipt).filter(([, count]) => count > 0);
    return (
      <SettingsBody divided>
        <div role="status" className="flex min-w-0 animate-fade-in flex-col items-start gap-3">
          <p className="title-card">
            Your data is deleted and this browser is signed out of the workspace.
          </p>
          {removed.length === 0 ? (
            <p className="text-sm text-text-muted">The workspace held nothing to remove.</p>
          ) : (
            <ul className="grid w-full grid-cols-1 gap-x-8 gap-y-1 text-sm text-text-muted @md:grid-cols-2">
              {removed.map(([name, count]) => (
                <li key={name}>
                  <span className="font-medium text-text tabular">{count}</span>{" "}
                  {removedLabel(name, count)}
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-text-muted">
            One audit entry recording this deletion, with these counts and no content, is kept until
            the retention period ends.
          </p>
          <Link href="/" prefetch={false} className="btn btn-secondary btn-sm">
            Back to the home page
          </Link>
        </div>
      </SettingsBody>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
      className="contents"
    >
      <SettingsBody>
        <div className="flex max-w-sm min-w-0 flex-col gap-1.5">
          <label htmlFor={inputId} className="field-label">
            Type <span className="font-mono">{phrase}</span> to confirm
          </label>
          <input
            id={inputId}
            value={typed}
            maxLength={100}
            disabled={disabled || busy}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            className="field font-mono"
          />
        </div>
        {error === null ? null : (
          <p role="alert" className={`animate-fade-in ${callout.danger}`}>
            {error}
          </p>
        )}
      </SettingsBody>
      <SettingsFooter
        tone="danger"
        hint={
          disabled ? "There is no workspace in this browser, so there is nothing to delete." : null
        }
      >
        <button type="submit" disabled={disabled || busy || !confirmed} className="btn btn-danger">
          {busy ? "Deleting…" : "Delete my data permanently"}
        </button>
      </SettingsFooter>
    </form>
  );
}
