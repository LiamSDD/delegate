"use client";

import { HOSTING_COPY, type HostingConnection } from "@delegate/studio";
import { useId, useState } from "react";

import { hostingClient } from "@/lib/studio/hosting-client";

import { actionButton, primaryButton } from "../run/primitives";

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
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-2 p-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-text-muted">{CONNECT_COPY.connectedAs}</dt>
        <dd className="min-w-0 truncate text-text">
          {connection.accountName} <span className="text-text-subtle">@{connection.username}</span>
        </dd>
        <dt className="text-text-muted">{CONNECT_COPY.team}</dt>
        <dd className="min-w-0 truncate text-text">
          {connection.teamName ?? CONNECT_COPY.personal}
        </dd>
        <dt className="text-text-muted">{CONNECT_COPY.tail}</dt>
        <dd className="font-mono text-text">…{connection.keyTail}</dd>
      </dl>
      <p className="text-2xs text-text-subtle">{HOSTING_COPY.connectedNote}</p>
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        className={`${actionButton} self-start`}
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
      className="flex flex-col gap-2"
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
      <label htmlFor={id} className="text-sm font-medium text-text">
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
        className="h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 font-mono text-sm text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <p className="text-2xs text-text-subtle">{HOSTING_COPY.tokenHelp}</p>
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        className={`${primaryButton} self-start`}
        disabled={busy || token.trim() === ""}
      >
        {busy ? CONNECT_COPY.connecting : CONNECT_COPY.connect}
      </button>
    </form>
  );
}
