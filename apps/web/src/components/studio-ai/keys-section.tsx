"use client";

import {
  AI_KEY_MAX_ORIGINS,
  AiOriginSchema,
  EXPORT_AI_CONFIG_PATH,
  type AiKeyRecord,
} from "@delegate/studio";
import { Copy, Download, KeyRound } from "lucide-react";
import { useState } from "react";

import type { AiKeyCreated } from "@/server/studio/ai/views";

import { createKey, revokeKey } from "./client";
import { buttonClass, fieldClass, labelClass, Notice, primaryClass, quietClass } from "./ui";

export function formatDay(iso: string | null): string {
  if (iso === null) return "No expiry";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function keyStatus(key: AiKeyRecord, now: number): "live" | "revoked" | "expired" {
  if (key.revokedAt !== null) return "revoked";
  if (key.expiresAt !== null && Date.parse(key.expiresAt) <= now) return "expired";
  return "live";
}

function copy(text: string): void {
  void navigator.clipboard.writeText(text).catch(() => undefined);
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function CreatedKey({ created, onDone }: { created: AiKeyCreated; onDone: () => void }) {
  const file = created.config === null ? null : `${JSON.stringify(created.config, null, 2)}\n`;
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent-soft p-3"
      role="status"
    >
      <p className="text-sm font-medium text-text">Copy this key now. It is shown once.</p>
      <p className="text-xs text-text-muted text-pretty">
        Delegate keeps only a hash of it. It works from {created.key.origins.join(", ")} until{" "}
        {formatDay(created.key.expiresAt)}. {created.followsHead}
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface px-2 py-1.5 font-mono text-xs text-text">
          {created.secret}
        </code>
        <button
          type="button"
          className={buttonClass}
          onClick={() => {
            copy(created.secret);
          }}
        >
          <Copy className="size-3.5" aria-hidden="true" />
          Copy
        </button>
      </div>
      {file === null ? (
        <Notice tone="neutral" title={`${EXPORT_AI_CONFIG_PATH} is not filled in`}>
          {created.configNote}
        </Notice>
      ) : (
        <div className="flex flex-col gap-1.5">
          <p className={labelClass}>
            {EXPORT_AI_CONFIG_PATH}, next to index.html in the exported site
          </p>
          <pre className="overflow-x-auto rounded-md border border-border bg-surface p-2 font-mono text-2xs text-text">
            {file}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                download(EXPORT_AI_CONFIG_PATH, file);
              }}
            >
              <Download className="size-3.5" aria-hidden="true" />
              Download
            </button>
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                copy(file);
              }}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              Copy file
            </button>
          </div>
        </div>
      )}
      <button type="button" className={`${primaryClass} self-end`} onClick={onDone}>
        I have saved it
      </button>
    </div>
  );
}

export function KeysSection({
  projectId,
  keys,
  keyLimit,
  now,
  onChanged,
}: {
  projectId: string;
  keys: readonly AiKeyRecord[];
  keyLimit: number;
  now: number;
  onChanged: () => void;
}) {
  const [origins, setOrigins] = useState<string[]>([""]);
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<AiKeyCreated | null>(null);
  const live = keys.filter((key) => keyStatus(key, now) === "live").length;

  const submit = async () => {
    const cleaned = [
      ...new Set(
        origins
          .map((origin) => origin.trim().replace(/\/+$/, "").toLowerCase())
          .filter((origin) => origin !== ""),
      ),
    ];
    const bad = cleaned.filter((origin) => !AiOriginSchema.safeParse(origin).success);
    if (cleaned.length === 0 || bad.length > 0) {
      setError(
        bad.length > 0
          ? `${bad.join(", ")} is not an https origin such as https://www.example.com.`
          : "Add the https origin your exported site is served from.",
      );
      return;
    }
    setPending(true);
    setError(null);
    const result = await createKey(projectId, cleaned);
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setCreated(result.value);
    setCreating(false);
    setOrigins([""]);
    onChanged();
  };

  const revoke = async (keyId: string) => {
    setError(null);
    const result = await revokeKey(projectId, keyId);
    if (!result.ok) setError(result.message);
    onChanged();
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-text-muted text-pretty">
        An exported copy of this site calls the gateway with a publishable key bound to the sites
        you name. Anyone can read the key in the site&apos;s code, so it is a filter, not a
        password: the daily allowance above is what protects this project.
      </p>
      {created === null ? null : (
        <CreatedKey
          created={created}
          onDone={() => {
            setCreated(null);
          }}
        />
      )}
      {keys.length === 0 ? null : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface">
          {keys.map((key) => {
            const status = keyStatus(key, now);
            return (
              <li key={key.id} className="flex items-start justify-between gap-3 px-3 py-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 font-mono text-xs text-text">
                    <KeyRound className="size-3 text-text-subtle" aria-hidden="true" />
                    {key.prefix}…
                  </span>
                  <span className="truncate text-2xs text-text-muted">
                    {key.origins.join(", ")}
                  </span>
                  <span className="text-2xs text-text-subtle">
                    {status === "live"
                      ? key.expiresAt === null
                        ? "No expiry"
                        : `Expires ${formatDay(key.expiresAt)}`
                      : status === "revoked"
                        ? "Revoked"
                        : "Expired with the project"}
                  </span>
                </div>
                {status === "live" ? (
                  <button
                    type="button"
                    className={quietClass}
                    onClick={() => {
                      void revoke(key.id);
                    }}
                  >
                    Revoke
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {creating ? (
        <form
          className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3"
          aria-label="Create a publishable key"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p className="text-xs text-text-muted">
            Sites that may use the key (https, up to {AI_KEY_MAX_ORIGINS})
          </p>
          {origins.map((origin, index) => (
            <input
              key={index}
              className={fieldClass}
              value={origin}
              inputMode="url"
              aria-label={`Origin ${String(index + 1)}`}
              placeholder="https://www.example.com"
              onChange={(event) => {
                setOrigins((current) =>
                  current.map((value, at) => (at === index ? event.target.value : value)),
                );
              }}
            />
          ))}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className={quietClass}
              disabled={origins.length >= AI_KEY_MAX_ORIGINS}
              onClick={() => {
                setOrigins((current) => [...current, ""]);
              }}
            >
              Add another site
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setCreating(false);
                  setError(null);
                }}
              >
                Cancel
              </button>
              <button type="submit" className={primaryClass} disabled={pending}>
                {pending ? "Creating…" : "Create key"}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={`${buttonClass} self-start`}
          disabled={live >= keyLimit}
          onClick={() => {
            setCreating(true);
          }}
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
          {live >= keyLimit ? `${String(keyLimit)} live keys: revoke one first` : "Create a key"}
        </button>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
