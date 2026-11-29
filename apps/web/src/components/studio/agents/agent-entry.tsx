"use client";

import { AgentListSchema } from "@delegate/sdk/contract";
import { Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/ui/page";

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
  model?: string;
  updatedAt?: string;
}

export function agentPath(id: string): string {
  return `/studio/agents/${id}`;
}

const updatedFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

function initials(name: string): string {
  const [first = "", second = ""] = name.trim().split(/\s+/);
  const letters = second === "" ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`;
  return letters === "" ? "A" : letters.toUpperCase();
}

export function AgentAvatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-lg bg-surface-2 font-medium text-text ring-1 ring-border ring-inset ${
        size === "sm" ? "size-8 text-xs" : "size-10 text-sm"
      }`}
    >
      {initials(name)}
    </span>
  );
}

export function AgentRows({ agents }: { agents: readonly AgentRow[] }) {
  return (
    <ul className="auto-grid [--auto-grid-min:17rem]">
      {agents.map((agent) => (
        <li key={agent.id} className="min-w-0">
          <Link
            href={agentPath(agent.id)}
            className="card card-interactive flex h-full min-w-0 flex-col gap-3 p-4 -outline-offset-2 focus-visible:rounded-lg"
          >
            <span className="flex min-w-0 items-start gap-3">
              <AgentAvatar name={agent.name} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
                <span className="title-card truncate">{agent.name}</span>
                <code className="truncate text-xs text-text-subtle">{agent.slug}</code>
              </span>
              <span className={agent.shared ? "badge badge-success" : "badge"}>
                {agent.shared ? "Public" : "Private"}
              </span>
            </span>
            <span
              className={`line-clamp-2 min-h-[2lh] text-sm text-pretty break-words ${
                agent.description === "" ? "text-text-subtle" : "text-text-muted"
              }`}
            >
              {agent.description === "" ? "No description yet." : agent.description}
            </span>
            <span className="mt-auto flex min-w-0 items-center gap-1.5 border-t border-border pt-3 text-xs text-text-subtle tabular">
              <span className="shrink-0">{`v${String(agent.version)}`}</span>
              {agent.model === undefined ? null : (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="min-w-0 truncate">{agent.model}</span>
                </>
              )}
              {agent.updatedAt === undefined ? null : (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">
                    Updated{" "}
                    <time dateTime={agent.updatedAt}>
                      {updatedFormat.format(new Date(agent.updatedAt))}
                    </time>
                  </span>
                </>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function AgentCardsLoading() {
  return (
    <ul aria-hidden="true" className="auto-grid [--auto-grid-min:17rem]">
      {[0, 1, 2].map((card) => (
        <li key={card} className="card flex flex-col gap-3 p-4">
          <span className="flex items-start gap-3">
            <span className="skeleton size-10 shrink-0 rounded-lg" />
            <span className="flex flex-1 flex-col gap-1.5 pt-0.5">
              <span className="skeleton h-4 w-32 max-w-full" />
              <span className="skeleton h-3 w-20 max-w-full" />
            </span>
          </span>
          <span className="flex flex-col gap-1.5">
            <span className="skeleton h-3.5 w-full" />
            <span className="skeleton h-3.5 w-2/3" />
          </span>
          <span className="skeleton mt-1 h-3 w-40 max-w-full" />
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
            model: agent.spec.model?.kind === "own" ? agent.spec.model.model : "Free models",
            updatedAt: agent.updatedAt,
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
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <h2 id="studio-agents" className="title-section">
          Your agents
        </h2>
        <Link href="/studio/agents" className="btn btn-ghost btn-sm">
          Manage agents
        </Link>
      </div>
      {loaded.kind === "loading" ? (
        <AgentCardsLoading />
      ) : loaded.kind === "error" ? (
        <p className={`${noticeClass} ${toneClass.error}`} role="alert">
          Your agents could not be loaded.
        </p>
      ) : loaded.agents.length === 0 ? (
        <EmptyState
          title="No agents yet"
          description="An agent answers from your knowledge on your site, in chat and over the API."
          action={
            <Link href="/studio/agents/new" className="btn btn-secondary btn-sm">
              New agent
            </Link>
          }
        />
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
    <div className="relative flex">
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
        title="Import an .agent.json file exported from a workspace"
        onClick={() => input.current?.click()}
      >
        <Upload aria-hidden="true" />
        {busy ? "Importing…" : "Import"}
      </button>
      {notice === null ? null : (
        <p
          className={`${noticeClass} ${toneClass[notice.tone]} absolute top-full left-0 z-20 mt-2 w-72 md:right-0 md:left-auto max-w-[calc(100vw-2rem)] animate-pop-in shadow-md`}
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
