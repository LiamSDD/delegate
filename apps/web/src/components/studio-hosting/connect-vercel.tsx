"use client";

import { HOSTING_COPY, type HostingConnection } from "@delegate/studio";
import { useId, useState } from "react";

import { hostingClient } from "@/lib/studio/hosting-client";

export const CONNECT_COPY = {
  label: "Vercel access token",
  connect: "Connect Vercel",
  connecting: "Checking the token…",
  disconnect: "Disconnect",
  disconnecting: "Disconnecting…",
  connectedAs: "Connected as",
  team: "Team",
  personal: "Personal account",
  tail: "Token ending",
} as const;

export function ConnectedAccount({
  connection,
  onDisconnected,
}: {
  connection: HostingConnection;
  onDisconnected: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="card-muted flex min-w-0 flex-col gap-3 p-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-text-muted">{CONNECT_COPY.connectedAs}</dt>
        <dd className="min-w-0 truncate text-text">
          {connection.accountName} <span className="text-text-subtle">@{connection.username}</span>
        </dd>
        <dt className="text-text-muted">{CONNECT_COPY.team}</dt>
        <dd className="min-w-0 truncate text-text">
          {connection.teamName ?? CONNECT_COPY.personal}
        </dd>
        <dt className="text-text-muted">{CONNECT_COPY.tail}</dt>
        <dd className="font-mono text-xs leading-5 text-text">…{connection.keyTail}</dd>
      </dl>
      <p className="field-hint text-pretty">{HOSTING_COPY.connectedNote}</p>
      {error === null ? null : (
        <p
          role="alert"
          className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
        >
          {error}
        </p>
      )}
      <button
        type="button"
        className="btn btn-secondary btn-sm self-start"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          void hostingClient.disconnect().then((result) => {
            setBusy(false);
            if (result.ok) onDisconnected();
            else setError(result.message);
          });
        }}
      >
        {busy ? CONNECT_COPY.disconnecting : CONNECT_COPY.disconnect}
      </button>
    </div>
  );
}

export function ConnectVercelForm({
  onConnected,
}: {
  onConnected: (connection: HostingConnection) => void;
}) {
  const id = useId();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (token.trim() === "" || busy) return;
        setBusy(true);
        setError(null);
        void hostingClient.connect(token.trim()).then((result) => {
          setBusy(false);
          if (!result.ok) {
            setError(result.message);
            return;
          }
          setToken("");
          if (result.data.connection !== null) onConnected(result.data.connection);
        });
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="field-label">
          {CONNECT_COPY.label}
        </label>
        <input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
          }}
          className="field font-mono"
        />
        <p className="field-hint text-pretty">{HOSTING_COPY.tokenHelp}</p>
      </div>
      {error === null ? null : (
        <p
          role="alert"
          className="animate-fade-in rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm break-words text-danger"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        className="btn btn-primary btn-sm self-start"
        disabled={busy || token.trim() === ""}
      >
        {busy ? CONNECT_COPY.connecting : CONNECT_COPY.connect}
      </button>
    </form>
  );
}
