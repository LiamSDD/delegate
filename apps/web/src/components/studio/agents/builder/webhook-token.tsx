"use client";

import { useState } from "react";
import { z } from "zod";

import { quietButton, toneClass } from "./fields";

const RotatedSchema = z.object({ token: z.string(), hookUrl: z.string() });

export function WebhookToken({
  agentId,
  tokenPrefix,
  fetchImpl,
}: {
  agentId: string;
  tokenPrefix: string | null;
  fetchImpl?: typeof fetch;
}) {
  const [created, setCreated] = useState<z.infer<typeof RotatedSchema> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rotate = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await (fetchImpl ?? ((input, init) => fetch(input, init)))(
        `/api/agents/${agentId}/webhook-token`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      if (!response.ok)
        throw new Error(`The token could not be created (${String(response.status)}).`);
      setCreated(RotatedSchema.parse(await response.json()));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The token could not be created.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-4">
      {created === null ? (
        <p className="text-sm text-text-muted">
          {tokenPrefix === null
            ? "No trigger token yet."
            : `A trigger token starting ${tokenPrefix}… is active. Creating a new one stops it.`}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-text">Copy this token now. It is not shown again.</p>
          <code className="rounded-md bg-surface-2 px-3 py-2 font-mono text-xs break-all text-text">
            {created.token}
          </code>
          <pre className="overflow-x-auto rounded-md bg-surface-2 px-3 py-2 font-mono text-2xs text-text-muted">
            {`curl -X POST ${created.hookUrl} \\\n  -H "Authorization: Bearer <DELEGATE_TRIGGER_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"message":"New order #1042"}'`}
          </pre>
          <p className="text-xs text-text-subtle">
            Up to 60 runs an hour; each answers 202 with the run&apos;s address.
          </p>
        </div>
      )}
      {error === null ? null : (
        <p className={`rounded-md border px-3 py-2 text-sm ${toneClass.error}`} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className={`${quietButton} self-start`}
        disabled={busy}
        onClick={() => {
          void rotate();
        }}
      >
        {busy
          ? "Creating…"
          : tokenPrefix === null && created === null
            ? "Create trigger token"
            : "Replace trigger token"}
      </button>
    </div>
  );
}
