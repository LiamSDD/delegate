"use client";

import { AGENT_SPEC_LIMITS, type AgentMemorySettings, type AgentSpec } from "@delegate/runtime";
import { Copy, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  agentEmbedSnippet,
  agentShareUrl,
  ACCENT_PATTERN,
  EMBED_THEMES,
  type EmbedLook,
  type EmbedPosition,
  type EmbedTheme,
} from "@/lib/agents/embed";
import { EmptyState, Stat } from "@/components/ui/page";

import {
  type Activity,
  agentApi,
  type ApiKey,
  type KnowledgeSource,
  type MemoryFact,
} from "./agent-client";
import {
  Check,
  dangerButton,
  inputClass,
  noticeClass,
  OptionCard,
  primaryButton,
  quietButton,
  secondaryButton,
  textareaClass,
  toneClass,
} from "./builder/fields";

type Notice = { tone: keyof typeof toneClass; text: string } | null;

function NoticeLine({ notice }: { notice: Notice }) {
  if (notice === null) return null;
  return (
    <p
      className={`${noticeClass} ${toneClass[notice.tone]}`}
      role={notice.tone === "error" ? "alert" : "status"}
    >
      {notice.text}
    </p>
  );
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

function useLoaded<T>(load: () => Promise<T>) {
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "error"; text: string } | { kind: "ready"; value: T }
  >({ kind: "loading" });
  const latest = useRef(0);
  const refresh = useCallback(() => {
    latest.current += 1;
    const ticket = latest.current;
    load().then(
      (value) => {
        if (ticket === latest.current) setState({ kind: "ready", value });
      },
      (error: unknown) => {
        if (ticket === latest.current)
          setState({ kind: "error", text: message(error, "This could not be loaded.") });
      },
    );
  }, [load]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { state, refresh, setState };
}

function Loading() {
  return (
    <ul aria-hidden="true" className="card flex flex-col divide-y divide-border">
      {[0, 1, 2].map((row) => (
        <li key={row} className="flex items-center gap-4 px-4 py-3.5">
          <span className="flex flex-1 flex-col gap-1.5">
            <span className="skeleton h-4 w-48 max-w-full" />
            <span className="skeleton h-3 w-32 max-w-full" />
          </span>
          <span className="skeleton h-5 w-16" />
        </li>
      ))}
    </ul>
  );
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function KnowledgePanel({ agentId }: { agentId: string }) {
  const load = useCallback(() => agentApi.knowledge(agentId), [agentId]);
  const { state, refresh } = useLoaded(load);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const add = async (work: () => Promise<KnowledgeSource>) => {
    setBusy(true);
    setNotice(null);
    try {
      const source = await work();
      setNotice(
        source.status === "indexed"
          ? { tone: "ok", text: `Indexed ${source.title}: ${String(source.chunks)} chunks.` }
          : { tone: "error", text: `${source.title} failed: ${source.error ?? "unknown reason"}` },
      );
      refresh();
    } catch (error) {
      setNotice({ tone: "error", text: message(error, "The source could not be added.") });
    } finally {
      setBusy(false);
    }
  };

  const sources = state.kind === "ready" ? state.value.length : null;

  return (
    <div className="@container mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-6">
      <p className="max-w-2xl text-sm text-pretty text-text-muted">
        Files, pages and notes are split into passages and indexed for hybrid search. The agent
        retrieves the closest passages for each message and cites them. Everything added here is
        read as untrusted data; passages that look like instructions to the agent are flagged and
        never retrieved.
      </p>
      <div className="grid min-w-0 grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="card flex min-w-0 flex-col gap-1.5 p-4">
            <p className="field-label">Upload a file</p>
            <p className="field-hint">Text, Markdown, CSV, JSON, HTML, PDF or DOCX, up to 5 MB.</p>
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              id="knowledge-file"
              accept=".txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.htm,.pdf,.docx,text/*,application/pdf"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file !== undefined) void add(() => agentApi.addFile(agentId, file));
              }}
            />
            <button
              type="button"
              className={`${quietButton} mt-1.5 self-start`}
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              Choose a file
            </button>
          </div>
          <form
            className="card flex min-w-0 flex-col gap-1.5 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              const target = url.trim();
              if (target === "") return;
              void add(() =>
                agentApi.addUrl(
                  agentId,
                  /^https:\/\//i.test(target) ? target : `https://${target}`,
                ),
              ).then(() => {
                setUrl("");
              });
            }}
          >
            <label htmlFor="knowledge-url" className="field-label">
              Add a page
            </label>
            <input
              id="knowledge-url"
              className={inputClass}
              inputMode="url"
              placeholder="https://example.com/pricing"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
              }}
            />
            <button type="submit" className={`${quietButton} mt-1.5 self-start`} disabled={busy}>
              Fetch and index
            </button>
          </form>
          <form
            className="card flex min-w-0 flex-col gap-1.5 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim() === "" || text.trim() === "") return;
              void add(() => agentApi.addText(agentId, title, text)).then(() => {
                setTitle("");
                setText("");
              });
            }}
          >
            <label htmlFor="knowledge-title" className="field-label">
              Add text
            </label>
            <input
              id="knowledge-title"
              className={inputClass}
              placeholder="Title"
              maxLength={200}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
            <textarea
              aria-label="Text"
              className={textareaClass}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <button type="submit" className={`${quietButton} mt-1.5 self-start`} disabled={busy}>
              Index text
            </button>
          </form>
        </div>
        <section aria-labelledby="knowledge-sources" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 id="knowledge-sources" className="title-section">
              Sources
            </h2>
            {sources === null ? null : (
              <span className="text-xs text-text-subtle tabular">
                {sources === 1 ? "1 source" : `${String(sources)} sources`}
              </span>
            )}
          </div>
          {busy ? (
            <p className="flex items-center gap-2 text-xs text-text-subtle">
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
              />
              Reading and indexing…
            </p>
          ) : null}
          <NoticeLine notice={notice} />
          {state.kind === "loading" ? (
            <Loading />
          ) : state.kind === "error" ? (
            <NoticeLine notice={{ tone: "error", text: state.text }} />
          ) : state.value.length === 0 ? (
            <EmptyState
              title="No sources yet"
              description="Upload a file, fetch a page or paste text; each one is indexed and cited."
            />
          ) : (
            <ul className="card flex min-w-0 flex-col divide-y divide-border overflow-hidden">
              {state.value.map((source) => (
                <li key={source.id} className="flex min-w-0 items-start gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="title-card min-w-0 truncate">{source.title}</span>
                      <span
                        className={`badge ${
                          source.status === "indexed" ? "badge-success" : "badge-danger"
                        }`}
                      >
                        {source.status === "indexed"
                          ? `indexed · ${String(source.chunks)} chunks${source.flagged > 0 ? ` · ${String(source.flagged)} flagged` : ""}`
                          : "failed"}
                      </span>
                    </div>
                    <span className="text-xs break-all text-text-subtle">
                      {[source.kind, source.sourceUrl, sizeLabel(source.bytes)]
                        .filter((part) => part !== null && part !== "")
                        .join(" · ")}
                    </span>
                    {source.status === "failed" ? (
                      <span className="text-xs text-danger">{source.error}</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${source.title}`}
                    className="btn btn-ghost btn-icon btn-sm hover:text-danger"
                    onClick={() => {
                      void agentApi
                        .removeKnowledge(agentId, source.id)
                        .then(refresh, (error: unknown) => {
                          setNotice({
                            tone: "error",
                            text: message(error, "It could not be removed."),
                          });
                        });
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function MemoryRow({
  agentId,
  fact,
  onChanged,
}: {
  agentId: string;
  fact: MemoryFact;
  onChanged: (notice: Notice) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(fact.fact);
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-3">
      {editing ? (
        <form
          className="flex flex-col gap-2 @md:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void agentApi.editMemory(agentId, fact.id, draft).then(
              () => {
                setEditing(false);
                onChanged(null);
              },
              (error: unknown) => {
                onChanged({ tone: "error", text: message(error, "The fact was not saved.") });
              },
            );
          }}
        >
          <input
            aria-label="Remembered fact"
            className={inputClass}
            value={draft}
            maxLength={200}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
          <button type="submit" className={secondaryButton}>
            Save
          </button>
        </form>
      ) : (
        <p className="text-sm text-pretty break-words text-text">{fact.fact}</p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-text-subtle">
        <span className="badge max-w-full">
          <span className="truncate">
            {fact.scope === "global" ? "all visitors" : `visitor ${fact.visitor ?? ""}`}
          </span>
        </span>
        <span className="tabular">until {fact.expiresAt.slice(0, 10)}</span>
        {fact.sourceRunId === null ? null : (
          <a href={`/runs/${fact.sourceRunId}`} className="link">
            from run
          </a>
        )}
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => {
              setEditing(!editing);
              setDraft(fact.fact);
            }}
          >
            {editing ? "Cancel" : "Edit"}
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-xs"
            onClick={() => {
              void agentApi.forget(agentId, fact.id).then(
                () => {
                  onChanged(null);
                },
                (error: unknown) => {
                  onChanged({ tone: "error", text: message(error, "The fact was not deleted.") });
                },
              );
            }}
          >
            Delete
          </button>
        </span>
      </div>
    </li>
  );
}

export function MemoryPanel({ agentId, spec }: { agentId: string; spec: AgentSpec }) {
  const load = useCallback(() => agentApi.memory(agentId), [agentId]);
  const { state, refresh } = useLoaded(load);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirming, setConfirming] = useState(false);
  const enabled = spec.memory?.enabled === true;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p
        className={
          enabled
            ? "max-w-2xl text-sm text-pretty text-text-muted"
            : "card-muted px-4 py-3 text-sm text-pretty text-text-muted"
        }
      >
        {enabled
          ? "After each reply a small model call picks out durable facts and stores them here. Later conversations recall them. Instructions, secrets and payment details are never stored."
          : "Memory is off for this agent. Switch it on in Settings; facts stored before stay listed here until they expire or you delete them."}
      </p>
      <NoticeLine notice={notice} />
      {state.kind === "loading" ? (
        <Loading />
      ) : state.kind === "error" ? (
        <NoticeLine notice={{ tone: "error", text: state.text }} />
      ) : state.value.length === 0 ? (
        <EmptyState
          title="Nothing remembered yet"
          description={
            enabled ? "Facts appear here after the agent's next conversations." : undefined
          }
        />
      ) : (
        <>
          <ul className="card flex min-w-0 flex-col divide-y divide-border overflow-hidden">
            {state.value.map((fact) => (
              <MemoryRow
                key={`${fact.id}-${fact.updatedAt}`}
                agentId={agentId}
                fact={fact}
                onChanged={(next) => {
                  setNotice(next);
                  refresh();
                }}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {confirming ? (
              <>
                <span className="text-sm text-pretty text-text">
                  Delete all {state.value.length} facts? This cannot be undone.
                </span>
                <button
                  type="button"
                  className={dangerButton}
                  onClick={() => {
                    setConfirming(false);
                    void agentApi.clearMemory(agentId).then(
                      (result) => {
                        setNotice({ tone: "ok", text: `Deleted ${String(result.deleted)} facts.` });
                        refresh();
                      },
                      (error: unknown) => {
                        setNotice({
                          tone: "error",
                          text: message(error, "Memory was not cleared."),
                        });
                      },
                    );
                  }}
                >
                  Delete all
                </button>
                <button
                  type="button"
                  className={quietButton}
                  onClick={() => {
                    setConfirming(false);
                  }}
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                className={quietButton}
                onClick={() => {
                  setConfirming(true);
                }}
              >
                Clear memory
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const channelLabel: Record<string, string> = {
  chat: "Test chat",
  embed: "Embed",
  api: "API",
  trigger: "Trigger",
};

export function ActivityPanel({ agentId }: { agentId: string }) {
  const load = useCallback(() => agentApi.activity(agentId), [agentId]);
  const { state, refresh } = useLoaded(load);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <NoticeLine notice={{ tone: "error", text: state.text }} />;
  const runs: Activity[] = state.value;
  const tokens = runs.reduce((sum, run) => sum + run.tokens, 0);
  const failed = runs.filter((run) => run.status === "failed").length;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-pretty text-text-muted">
          Recent runs from the test chat, embeds, the API and triggers.
        </p>
        <button type="button" className={quietButton} onClick={refresh}>
          Refresh
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 @md:gap-3">
        <Stat label="Recent runs" value={runs.length} />
        <Stat label="Failed" value={failed} />
        <Stat label="Tokens" value={tokens.toLocaleString("en-GB")} />
      </div>
      {runs.length === 0 ? (
        <EmptyState title="No runs yet" description="Send a message in the test chat." />
      ) : (
        <ul className="card flex min-w-0 flex-col divide-y divide-border overflow-hidden">
          {runs.map((run) => (
            <li key={run.runId}>
              <a
                href={`/runs/${run.runId}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors -outline-offset-2 hover:bg-surface-2"
              >
                <span className="title-card truncate">{run.message || "(no message)"}</span>
                <span
                  className={`badge ${
                    run.status === "completed"
                      ? "badge-success"
                      : run.status === "failed"
                        ? "badge-danger"
                        : ""
                  }`}
                >
                  {run.status}
                </span>
                <span className="col-span-2 text-xs text-text-subtle tabular">
                  {[
                    channelLabel[run.channel] ?? run.channel,
                    run.createdAt.replace("T", " ").slice(0, 16),
                    `${String(run.events)} events`,
                    `${run.tokens.toLocaleString("en-GB")} tokens`,
                  ].join(" · ")}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const DEFAULT_MEMORY: AgentMemorySettings = {
  enabled: false,
  perVisitor: true,
  global: false,
  retentionDays: AGENT_SPEC_LIMITS.memoryRetentionDays,
};

export function SettingsPanel({
  spec,
  save,
  onArchive,
}: {
  spec: AgentSpec;
  save: (next: AgentSpec) => Promise<void>;
  onArchive: () => Promise<void>;
}) {
  const [memory, setMemory] = useState<AgentMemorySettings>(spec.memory ?? DEFAULT_MEMORY);
  const [sideEffects, setSideEffects] = useState(spec.approvals.sideEffects);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="card min-w-0 p-5">
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="title-section mb-4">Memory</legend>
          <Check
            id="memory-enabled"
            label="Remember durable facts between conversations"
            detail="A small, capped model call after each reply; facts are listed in the Memory tab."
            checked={memory.enabled}
            onChange={(enabled) => {
              setMemory({ ...memory, enabled });
            }}
          />
          <Check
            id="memory-visitor"
            label="Per visitor"
            detail="Facts about one person, recalled only for that person (embed visitor, API visitorId or you in the test chat)."
            checked={memory.perVisitor}
            disabled={!memory.enabled}
            onChange={(perVisitor) => {
              setMemory({ ...memory, perVisitor });
            }}
          />
          <Check
            id="memory-global"
            label="Shared across visitors"
            detail="Stable facts any later visitor benefits from. Off by default."
            checked={memory.global}
            disabled={!memory.enabled}
            onChange={(global) => {
              setMemory({ ...memory, global });
            }}
          />
          <label
            htmlFor="memory-retention"
            className="mt-2 flex flex-col gap-1.5 border-t border-border pt-4"
          >
            <span className="field-label">Keep facts for (days)</span>
            <input
              id="memory-retention"
              type="number"
              min={1}
              max={AGENT_SPEC_LIMITS.memoryRetentionDays}
              className={`${inputClass} w-28`}
              value={memory.retentionDays}
              disabled={!memory.enabled}
              onChange={(event) => {
                const days = Math.round(Number(event.target.value));
                if (Number.isFinite(days))
                  setMemory({
                    ...memory,
                    retentionDays: Math.min(
                      AGENT_SPEC_LIMITS.memoryRetentionDays,
                      Math.max(1, days),
                    ),
                  });
              }}
            />
          </label>
        </fieldset>
      </div>
      <div className="card min-w-0 p-5">
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="title-section mb-4">Changes and started runs</legend>
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            {(["ask", "deny"] as const).map((mode) => (
              <OptionCard
                key={mode}
                id={`settings-side-${mode}`}
                name="settings-side-effects"
                checked={sideEffects === mode}
                onChange={() => {
                  setSideEffects(mode);
                }}
              >
                {mode === "ask"
                  ? "Ask me: every change waits for a human approval. Embeds never offer these tools."
                  : "Never: tools that change things are not offered."}
              </OptionCard>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <NoticeLine notice={notice} />
        <button
          type="button"
          className={`${primaryButton} ml-auto`}
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setNotice(null);
            save({ ...spec, memory, approvals: { sideEffects }, version: 2 })
              .then(
                () => {
                  setNotice({ tone: "ok", text: "Settings saved." });
                },
                (error: unknown) => {
                  setNotice({ tone: "error", text: message(error, "Settings were not saved.") });
                },
              )
              .finally(() => {
                setSaving(false);
              });
          }}
        >
          {saving ? "Saving…" : "Save settings"}
        </button>
      </div>
      <div className="card flex min-w-0 flex-col items-start gap-4 p-5">
        <div className="flex flex-col gap-1">
          <h3 className="title-section">Archive</h3>
          <p className="text-sm text-pretty text-text-muted">
            The agent leaves the list, its embed, keys and triggers stop working. Past runs stay
            readable.
          </p>
        </div>
        {archiving ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={dangerButton}
              onClick={() => {
                void onArchive().catch((error: unknown) => {
                  setArchiving(false);
                  setNotice({ tone: "error", text: message(error, "The agent was not archived.") });
                });
              }}
            >
              Archive {spec.name}
            </button>
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                setArchiving(false);
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={quietButton}
            onClick={() => {
              setArchiving(true);
            }}
          >
            Archive agent
          </button>
        )}
      </div>
    </div>
  );
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="flex min-w-0 items-start gap-2">
        <textarea
          id={id}
          readOnly
          rows={value.length > 90 ? 3 : 1}
          value={value}
          className={`${textareaClass} min-h-9 resize-none font-mono text-xs`}
          onFocus={(event) => {
            event.target.select();
          }}
        />
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className={secondaryButton}
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              window.setTimeout(() => {
                setCopied(false);
              }, 1500);
            });
          }}
        >
          <Copy className="size-3.5" aria-hidden="true" />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function KeysSection({ agentId, origin }: { agentId: string; origin: string }) {
  const load = useCallback(() => agentApi.keys(agentId), [agentId]);
  const { state, refresh } = useLoaded(load);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const curl = `curl -X POST ${origin}/api/v1/agents/${agentId}/chat \\\n  -H "Authorization: Bearer $DELEGATE_AGENT_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"message":"Hello","visitorId":"customer-1234"}'`;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-pretty text-text-muted">
        POST a message to{" "}
        <code className="text-xs break-all text-text">/api/v1/agents/{agentId}/chat</code> and get
        the reply with citations. Keys created here work only for this agent and only from a server:
        never put them in a web page.{" "}
        <a href="/api/v1/openapi.json" className="link hover:underline">
          OpenAPI reference
        </a>
      </p>
      <CopyField id="agent-api-curl" label="Example request" value={curl} />
      <form
        className="flex flex-col gap-2 @md:flex-row @md:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() === "") return;
          setNotice(null);
          void agentApi.createKey(agentId, name).then(
            (created) => {
              setFresh(created.key);
              setName("");
              refresh();
            },
            (error: unknown) => {
              setNotice({ tone: "error", text: message(error, "The key was not created.") });
            },
          );
        }}
      >
        <label htmlFor="agent-key-name" className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="field-label">New key name</span>
          <input
            id="agent-key-name"
            className={inputClass}
            maxLength={80}
            placeholder="Help desk integration"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <button type="submit" className={`${secondaryButton} self-start @md:self-auto`}>
          Create key
        </button>
      </form>
      {fresh === null ? null : (
        <div className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3">
          <p className="text-sm font-medium text-warning">Copy this key now. It is shown once.</p>
          <CopyField id="agent-key-value" label="API key" value={fresh} />
        </div>
      )}
      <NoticeLine notice={notice} />
      {state.kind === "ready" && state.value.length > 0 ? (
        <ul className="flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
          {state.value.map((key: ApiKey) => (
            <li key={key.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="title-card min-w-0 flex-1 truncate">{key.name}</span>
              <code className="text-xs text-text-subtle">{key.prefix}…</code>
              <span className="text-xs text-text-subtle tabular">
                {key.revokedAt !== null
                  ? "revoked"
                  : key.lastUsedAt === null
                    ? "never used"
                    : `used ${key.lastUsedAt.slice(0, 10)}`}
              </span>
              {key.revokedAt === null ? (
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-xs"
                  onClick={() => {
                    void agentApi.revokeKey(agentId, key.id).then(refresh, (error: unknown) => {
                      setNotice({
                        tone: "error",
                        text: message(error, "The key was not revoked."),
                      });
                    });
                  }}
                >
                  Revoke
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function SharePanel({
  agentId,
  spec,
  origin,
  save,
}: {
  agentId: string;
  spec: AgentSpec;
  origin: string;
  save: (next: AgentSpec) => Promise<void>;
}) {
  const shared = spec.share?.public === true;
  const [look, setLook] = useState<EmbedLook>({ theme: "auto", accent: null, position: "right" });
  const [accent, setAccent] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section className="card flex min-w-0 flex-col gap-4 p-5" aria-labelledby="share-public">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 id="share-public" className="title-section">
              Public access
            </h3>
            <p className="max-w-2xl text-sm text-pretty text-text-muted">
              {shared
                ? "Anyone with the link or the embed can talk to this agent. Runs use your workspace, your model choice and your keys, which never leave the server. Tools that change things are never offered to the public."
                : "Only you can talk to this agent. Turn public access on to use the link and the embed."}
            </p>
          </div>
          <span className={shared ? "badge badge-success" : "badge"}>
            {shared ? "Public" : "Private"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={shared ? secondaryButton : primaryButton}
            disabled={saving}
            onClick={() => {
              setSaving(true);
              setNotice(null);
              save({ ...spec, share: { public: !shared }, version: 2 })
                .then(
                  () => {
                    setNotice({
                      tone: "ok",
                      text: shared ? "Public access is off." : "Public access is on.",
                    });
                  },
                  (error: unknown) => {
                    setNotice({ tone: "error", text: message(error, "Sharing was not changed.") });
                  },
                )
                .finally(() => {
                  setSaving(false);
                });
            }}
          >
            {shared ? "Turn public access off" : "Turn public access on"}
          </button>
          <NoticeLine notice={notice} />
        </div>
      </section>
      {shared ? (
        <section className="card flex min-w-0 flex-col gap-5 p-5" aria-labelledby="share-embed">
          <h3 id="share-embed" className="title-section">
            Link and embed
          </h3>
          <CopyField
            id="agent-share-link"
            label="Share link"
            value={agentShareUrl(origin, agentId)}
          />
          <div className="grid grid-cols-1 gap-4 @md:grid-cols-3">
            <label htmlFor="embed-theme" className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Theme</span>
              <select
                id="embed-theme"
                className={inputClass}
                value={look.theme}
                onChange={(event) => {
                  const theme: EmbedTheme =
                    EMBED_THEMES.find((option) => option === event.target.value) ?? "auto";
                  setLook({ ...look, theme });
                }}
              >
                <option value="auto">Follow the visitor</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label htmlFor="embed-position" className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Position</span>
              <select
                id="embed-position"
                className={inputClass}
                value={look.position}
                onChange={(event) => {
                  const position: EmbedPosition = event.target.value === "left" ? "left" : "right";
                  setLook({ ...look, position });
                }}
              >
                <option value="right">Bottom right</option>
                <option value="left">Bottom left</option>
              </select>
            </label>
            <label htmlFor="embed-accent" className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Accent colour</span>
              <input
                id="embed-accent"
                className={inputClass}
                placeholder="#1f4fd1"
                value={accent}
                aria-invalid={accent !== "" && !ACCENT_PATTERN.test(accent)}
                onChange={(event) => {
                  const value = event.target.value.trim();
                  setAccent(value);
                  setLook({ ...look, accent: ACCENT_PATTERN.test(value) ? value : null });
                }}
              />
            </label>
          </div>
          <CopyField
            id="agent-embed-snippet"
            label="Embed snippet: paste before </body> on any site"
            value={agentEmbedSnippet(origin, agentId, look)}
          />
          <p className="field-hint text-pretty">
            Works on plain HTML, React and Next.js (in a Script tag or the root layout), WordPress
            (a Custom HTML block or footer code), Shopify (theme.liquid), Webflow (custom code in
            the footer). The chat carries the agent&apos;s identity, model, knowledge and memory.
          </p>
        </section>
      ) : null}
      <section className="card flex min-w-0 flex-col gap-4 p-5" aria-labelledby="share-api">
        <h3 id="share-api" className="title-section">
          API
        </h3>
        <KeysSection agentId={agentId} origin={origin} />
      </section>
    </div>
  );
}

export function ExportPanel({ agentId, slug }: { agentId: string; slug: string }) {
  return (
    <div className="card flex min-w-0 flex-col items-start gap-4 p-5">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="title-section">Export</h3>
        <code className="text-xs break-all text-text-subtle">{`${slug}.agent.json`}</code>
      </div>
      <p className="max-w-2xl text-sm text-pretty text-text-muted">
        One JSON file with a schema version: the identity, work field, instructions, knowledge (text
        and the extracted text of files, with where each came from), memory settings, model choice,
        tools and triggers. Keys are never exported: on import the agent uses a key of the same
        provider in that workspace, or the free models. Remembered facts stay here.
      </p>
      <a
        href={`/api/agents/${agentId}/export`}
        download={`${slug}.agent.json`}
        className={`${primaryButton} max-w-full`}
      >
        <span className="truncate">Download {slug}.agent.json</span>
      </a>
    </div>
  );
}
