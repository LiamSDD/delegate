"use client";

import type { HostingConnection } from "@delegate/studio";
import { useState } from "react";

import { ConnectedAccount, ConnectVercelForm } from "../studio-hosting/connect-vercel";

export function HostingPanel({
  initial,
  available,
  unavailableMessage,
}: {
  initial: HostingConnection | null;
  available: boolean;
  unavailableMessage: string;
}) {
  const [connection, setConnection] = useState(initial);
  if (!available && connection === null)
    return (
      <p className="max-w-2xl border-t border-border pt-6 text-sm text-text-muted text-pretty">
        {unavailableMessage}
      </p>
    );
  return (
    <section
      aria-label="Vercel account"
      className="flex max-w-xl min-w-0 flex-col gap-3 border-t border-border pt-6"
    >
      {connection === null ? (
        <ConnectVercelForm onConnected={setConnection} />
      ) : (
        <ConnectedAccount
          connection={connection}
          onDisconnected={() => {
            setConnection(null);
          }}
        />
      )}
    </section>
  );
}
