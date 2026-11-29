"use client";

import { AgentListSchema } from "@delegate/sdk/contract";
import { ArrowRight, Bot, FileUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { agentApi } from "./agent-client";
import { AgentBuilder } from "./builder/agent-builder";
import { quietButton, toneClass } from "./builder/fields";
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
    <ul className="flex flex-col">
      {agents.map((agent) => (
        <li key={agent.id}>
          <Link
            href={agentPath(agent.id)}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border py-4 transition-colors hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-base font-medium text-text">{agent.name}</span>
              <span className="truncate text-xs text-text-muted">
                {agent.description === "" ? agent.slug : agent.description}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <span className="hidden font-mono text-2xs text-text-subtle sm:inline">
                {`v${String(agent.version)}${agent.shared ? " · public" : ""}`}
              </span>
              <ArrowRight
                className="size-4 text-text-subtle transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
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
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-3">
        <h2
          id="studio-agents"
          className="font-mono text-2xs tracking-label text-text-subtle uppercase"
        >
          Your agents
        </h2>
        <Link href="/studio/agents" className="text-xs text-text-muted hover:text-text">
          Manage agents
        </Link>
      </div>
      {loaded.kind === "loading" ? (
        <span
          aria-hidden="true"
          className="h-4 w-48 rounded bg-surface-2 motion-safe:animate-pulse"
        />
      ) : loaded.kind === "error" ? (
        <p className="text-sm text-text-muted">Your agents could not be loaded.</p>
      ) : loaded.agents.length === 0 ? (
        <p className="max-w-xl text-sm text-text-muted">
          No agents yet. An agent answers on your site, in an app or over the API with its own
          identity, knowledge and memory.{" "}
          <Link href="/studio/agents/new" className="text-accent hover:underline">
            Build one
          </Link>
          .
        </p>
      ) : (
        <AgentRows agents={loaded.agents.slice(0, 6)} />
      )}
    </section>
  );
}

export function BuildAgentLink() {
  return (
    <Link
      href="/studio/agents/new"
      className="inline-flex h-8 items-center gap-2 self-start rounded-md border border-border px-3 text-sm text-text-muted transition-colors hover:border-border-strong hover:text-text"
    >
      <Bot className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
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
    <div className="flex flex-col gap-2">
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
        className={`${quietButton} gap-2 self-start`}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <FileUp className="size-3.5" aria-hidden="true" />
        {busy ? "Importing…" : "Import an agent file"}
      </button>
      {notice === null ? null : (
        <p
          className={`rounded-md border px-3 py-2 text-sm ${toneClass[notice.tone]}`}
          role="status"
        >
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
