"use client";

import type { HostingConnection } from "@delegate/studio";
import { useState } from "react";

import { ConnectedAccount, ConnectVercelForm } from "../studio-hosting/connect-vercel";

import { SettingsBody, SettingsSection } from "./section";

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
  return (
    <SettingsSection
      id="vercel-account"
      title="Vercel account"
      actions={
        connection === null ? (
          <span className="badge">Not connected</span>
        ) : (
          <span className="badge badge-success">Connected</span>
        )
      }
    >
      <SettingsBody key={connection === null ? "connect" : "connected"} className="animate-fade-in">
        {!available && connection === null ? (
          <p className="max-w-2xl text-sm text-text-muted text-pretty">{unavailableMessage}</p>
        ) : connection === null ? (
          <div className="flex max-w-xl min-w-0 flex-col break-words">
            <ConnectVercelForm onConnected={setConnection} />
          </div>
        ) : (
          <ConnectedAccount
            connection={connection}
            onDisconnected={() => {
              setConnection(null);
            }}
          />
        )}
      </SettingsBody>
    </SettingsSection>
  );
}
