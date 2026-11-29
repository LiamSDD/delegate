"use client";

import { AgentListSchema } from "@delegate/sdk/contract";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { agentApi } from "./agent-client";
import { AgentBuilder } from "./builder/agent-builder";
import { noticeClass, toneClass } from "./builder/fields";
import { type ConnectorOption } from "./builder/tool-picker";

export interface AgentRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  version: number;
  shared: boolean;
}

export function agentPath(id: string): string {
  return `/studio/agents/${id}`;
}

export function AgentRows({ agents }: { agents: readonly AgentRow[] }) {
  return (
    <ul className="card flex flex-col divide-y divide-border overflow-hidden">
      {agents.map((agent) => (
        <li key={agent.id}>
          <Link
            href={agentPath(agent.id)}
            className="flex min-w-0 items-center gap-4 px-4 py-3 transition-colors -outline-offset-2 hover:bg-surface-2"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium text-text">{agent.name}</span>
              <span className="truncate text-xs text-text-muted">
                {agent.description === "" ? agent.slug : agent.description}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {agent.shared ? <span className="badge badge-success">Public</span> : null}
              <span className="badge">{`v${String(agent.version)}`}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

type Loaded =
  { kind: "loading" } | { kind: "off" } | { kind: "error" } | { kind: "ready"; agents: AgentRow[] };

export function StudioAgentsSection() {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    void fetch("/api/agents")
      .then(async (response) => {
        if (response.status === 404) return { kind: "off" } as const;
        if (!response.ok) return { kind: "error" } as const;
        const list = AgentListSchema.parse(await response.json());
        return {
          kind: "ready",
          agents: list.data.map((agent) => ({
            id: agent.id,
            name: agent.name,
            slug: agent.slug,
            description: agent.description,
            version: agent.version,
            shared: agent.spec.share?.public === true,
          })),
        } as const;
      })
      .catch(() => ({ kind: "error" }) as const)
      .then((next) => {
        if (live) setLoaded(next);
      });
    return () => {
      live = false;
    };
  }, []);
  if (loaded.kind === "off") return null;
  return (
    <section
      aria-labelledby="studio-agents"
      aria-busy={loaded.kind === "loading"}
      className="flex flex-col gap-4"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="studio-agents" className="font-serif text-xl tracking-heading text-text">
          Your agents
        </h2>
        <Link href="/studio/agents" className="btn btn-ghost btn-sm">
          Manage agents
        </Link>
      </div>
      {loaded.kind === "loading" ? (
        <ul aria-hidden="true" className="card flex flex-col divide-y divide-border">
          {[0, 1].map((row) => (
            <li key={row} className="flex items-center gap-4 px-4 py-3">
              <span className="flex flex-1 flex-col gap-1.5">
                <span className="skeleton h-4 w-40" />
                <span className="skeleton h-3 w-64 max-w-full" />
              </span>
              <span className="skeleton h-5 w-8" />
            </li>
          ))}
        </ul>
      ) : loaded.kind === "error" ? (
        <p className={`${noticeClass} ${toneClass.error}`} role="alert">
          Your agents could not be loaded.
        </p>
      ) : loaded.agents.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-4">
          <p className="max-w-xl text-sm text-pretty text-text-muted">
            No agents yet. An agent answers on your site, in an app or over the API with its own
            identity, knowledge and memory.
          </p>
          <Link href="/studio/agents/new" className="btn btn-secondary btn-sm">
            Build one
          </Link>
        </div>
      ) : (
        <AgentRows agents={loaded.agents.slice(0, 6)} />
      )}
    </section>
  );
}

export function BuildAgentLink() {
  return (
    <Link href="/studio/agents/new" className="btn btn-secondary btn-sm self-start">
      Or build an agent
    </Link>
  );
}

export function ImportAgent() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: keyof typeof toneClass; text: string } | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      <input
        ref={input}
        id="agent-import-file"
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file === undefined) return;
          setBusy(true);
          setNotice(null);
          file
            .text()
            .then((text) => agentApi.importBundle(JSON.parse(text)))
            .then(
              (imported) => {
                if (imported.notes.length === 0) {
                  router.push(agentPath(imported.id));
                  return;
                }
                setNotice({ tone: "warn", text: `Imported. ${imported.notes.join(" ")}` });
                router.push(agentPath(imported.id));
              },
              (error: unknown) => {
                setNotice({
                  tone: "error",
                  text:
                    error instanceof SyntaxError
                      ? "That file is not JSON."
                      : error instanceof Error
                        ? error.message
                        : "The agent could not be imported.",
                });
              },
            )
            .finally(() => {
              setBusy(false);
            });
        }}
      />
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? "Importing…" : "Import an agent file"}
      </button>
      {notice === null ? null : (
        <p className={`${noticeClass} ${toneClass[notice.tone]}`} role="status">
          {notice.text}
        </p>
      )}
    </div>
  );
}

export function NewAgentBuilder({
  connectors,
  triggersEnabled,
}: {
  connectors: readonly ConnectorOption[];
  triggersEnabled: boolean;
}) {
  const router = useRouter();
  return (
    <AgentBuilder
      connectors={connectors}
      triggersEnabled={triggersEnabled}
      showTestChat={false}
      onSaved={(saved) => {
        router.push(`${agentPath(saved.id)}?tab=chat`);
      }}
    />
  );
}
