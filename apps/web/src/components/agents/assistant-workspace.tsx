"use client";

import { ArrowUpRight, Check, Copy } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";

import { PageHeader, PageShell, Stat } from "@/components/ui/page";
import { embedSnippet } from "@/lib/agents/embed";
import { AGENT_COMMAND_EVENT } from "@/lib/commands";
import type { AssistantArtifact, AssistantEvals, GapsReport } from "@/lib/m3-contract";
import { hostOf, passRateLabel } from "@/lib/runs/build-agent";
import { Eyebrow } from "../run/primitives";
import { AssistantChat } from "./assistant-chat";
import { corpusSummary, EvalResults, GapsList } from "./deliverables";

type PanelId = "embed" | "evals" | "gaps" | "settings";

const PANELS: { id: PanelId; label: string }[] = [
  { id: "embed", label: "Embed" },
  { id: "evals", label: "Evals" },
  { id: "gaps", label: "Gaps" },
  { id: "settings", label: "Settings" },
];

export interface AssistantWorkspaceProps {
  assistant: AssistantArtifact;
  evals: AssistantEvals | null;
  gaps: GapsReport | null;
  runId: string;
  runFinished: boolean;
  origin: string;
  maxQuestion: number;
}

function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = useCallback((text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 1600);
    });
  }, []);
  return [copied, copy];
}

function EmbedPanel({ assistant, origin }: { assistant: AssistantArtifact; origin: string }) {
  const snippet = embedSnippet(origin, assistant.id);
  const [copied, copy] = useCopy();

  useEffect(() => {
    const onCommand = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "agent-copy-embed") copy(snippet);
    };
    window.addEventListener(AGENT_COMMAND_EVENT, onCommand);
    return () => {
      window.removeEventListener(AGENT_COMMAND_EVENT, onCommand);
    };
  }, [copy, snippet]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">
        Paste before <code className="text-xs text-text">&lt;/body&gt;</code> on any page. It adds a
        launcher in the corner that opens this assistant in an isolated frame.
      </p>
      <div className="relative min-w-0">
        <pre className="code-block pr-12 leading-5">
          <code>{snippet}</code>
        </pre>
        <button
          type="button"
          onClick={() => {
            copy(snippet);
          }}
          aria-label="Copy embed snippet"
          className="btn btn-secondary btn-icon btn-sm absolute top-1.5 right-1.5"
        >
          {copied ? (
            <Check className="size-3.5 text-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
        </button>
        <span aria-live="polite" className="sr-only">
          {copied ? "Snippet copied" : ""}
        </span>
      </div>
      <ul className="flex flex-col gap-1 text-xs text-pretty text-text-subtle">
        <li>Public chat: 20 questions per hour per visitor IP, 500 characters each.</li>
        <li>The frame only talks to {hostOf(origin)}; no cookies from the host page.</li>
      </ul>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="title-card">Preview</span>
          <a
            href={`/embed/${assistant.id}`}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 text-xs font-medium text-text-muted transition-colors hover:text-accent"
          >
            Open frame
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </a>
        </div>
        <div className="relative h-[26rem] overflow-hidden rounded-lg border border-border bg-surface-2/60">
          <iframe
            src={`/embed/${assistant.id}`}
            title={`${assistant.name} widget preview`}
            loading="lazy"
            className="absolute right-3 bottom-3 h-[23rem] w-[min(22rem,calc(100%-1.5rem))] rounded-lg border border-border bg-surface shadow-lg"
          />
        </div>
      </div>
    </div>
  );
}

function SettingsPanel({ assistant }: { assistant: AssistantArtifact }) {
  return (
    <dl className="card flex min-w-0 flex-col divide-y divide-border text-sm">
      <div className="flex min-w-0 flex-col gap-1.5 p-4">
        <dt>
          <Eyebrow>Scope</Eyebrow>
        </dt>
        <dd className="flex flex-col gap-1 text-text">
          <span>Covers: {assistant.scope.covers.join("; ")}</span>
          {assistant.scope.excludes.length === 0 ? null : (
            <span className="text-text-muted">Declines: {assistant.scope.excludes.join("; ")}</span>
          )}
        </dd>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 p-4">
        <dt>
          <Eyebrow>Refusal policy</Eyebrow>
        </dt>
        <dd className="text-text-muted">{assistant.refusalPolicy}</dd>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 p-4">
        <dt>
          <Eyebrow>Model chain</Eyebrow>
        </dt>
        <dd className="flex flex-col gap-1.5">
          {(
            [
              ["answer", assistant.modelChain.answer],
              ["rerank", assistant.modelChain.rerank],
            ] as const
          ).map(([role, chain]) => (
            <div key={role} className="flex flex-wrap items-center gap-1.5">
              <span className="w-14 shrink-0 text-xs text-text-subtle">{role}</span>
              {chain.length === 0 ? (
                <span className="text-xs text-text-subtle">none</span>
              ) : (
                chain.map((entry, index) => (
                  <span
                    key={`${entry.provider}-${entry.model}`}
                    className="badge h-auto min-h-5 max-w-full py-0.5 break-all whitespace-normal"
                  >
                    {index + 1}. {entry.model} · {entry.provider}
                  </span>
                ))
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-14 shrink-0 text-xs text-text-subtle">embed</span>
            {assistant.modelChain.embeddings === undefined ? (
              <span className="text-xs text-text-subtle">
                none · {assistant.retrieval.mode} retrieval
              </span>
            ) : (
              <span className="badge h-auto min-h-5 max-w-full py-0.5 break-all whitespace-normal">
                {assistant.modelChain.embeddings.model} · {assistant.modelChain.embeddings.provider}{" "}
                · {assistant.modelChain.embeddings.dimensions}d
              </span>
            )}
          </div>
        </dd>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 p-4">
        <dt>
          <Eyebrow>Prompt versions</Eyebrow>
        </dt>
        <dd className="flex flex-wrap gap-1.5">
          {Object.entries(assistant.prompts).map(([name, version]) => (
            <span key={name} className="badge">
              {name} v{version}
            </span>
          ))}
        </dd>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 p-4">
        <dt>
          <Eyebrow>System prompt · read-only</Eyebrow>
        </dt>
        <dd>
          <pre className="code-block max-h-80 overflow-auto leading-5 whitespace-pre-wrap text-text-muted">
            {assistant.systemPrompt}
          </pre>
        </dd>
      </div>
    </dl>
  );
}

export function AssistantWorkspace({
  assistant,
  evals,
  gaps,
  runId,
  runFinished,
  origin,
  maxQuestion,
}: AssistantWorkspaceProps) {
  const [panel, setPanel] = useState<PanelId>("embed");
  const tabs = useRef<Record<PanelId, HTMLButtonElement | null>>({
    embed: null,
    evals: null,
    gaps: null,
    settings: null,
  });
  const passRate = evals?.passRate ?? assistant.passRate ?? null;
  const [copied, copy] = useCopy();

  useEffect(() => {
    const onCommand = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "agent-copy-embed") setPanel("embed");
    };
    window.addEventListener(AGENT_COMMAND_EVENT, onCommand);
    return () => {
      window.removeEventListener(AGENT_COMMAND_EVENT, onCommand);
    };
  }, []);

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = PANELS[(index + delta + PANELS.length) % PANELS.length];
    if (next === undefined) return;
    setPanel(next.id);
    tabs.current[next.id]?.focus();
  };

  return (
    <PageShell width="wide">
      <PageHeader
        eyebrow={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href="/agents" className="transition-colors hover:text-text">
              Agents
            </Link>
            <span aria-hidden="true">/</span>
            <span className="min-w-0 break-all">{hostOf(assistant.url)}</span>
          </span>
        }
        title={assistant.name}
        description={assistant.goal}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setPanel("embed");
                copy(embedSnippet(origin, assistant.id));
              }}
            >
              {copied ? (
                <Check className="text-success" aria-hidden="true" />
              ) : (
                <Copy aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy embed"}
            </button>
            <a
              href={`/embed/${assistant.id}`}
              target="_blank"
              rel="noopener"
              className="btn btn-ghost"
            >
              Preview
              <ArrowUpRight aria-hidden="true" />
            </a>
          </>
        }
        meta={
          <>
            <span
              className={
                assistant.status === "ready" ? "badge badge-success" : "badge badge-warning"
              }
            >
              {assistant.status === "ready" ? "Ready" : "Draft"}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <a
                href={assistant.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex min-w-0 items-center gap-0.5 transition-colors hover:text-text"
              >
                <span className="break-all">{hostOf(assistant.url)}</span>
                <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
              </a>
              <span aria-hidden="true">·</span>
              <span>
                Built from run{" "}
                <Link
                  href={`/runs/${runId}`}
                  className="font-mono text-text-muted underline decoration-border-strong underline-offset-4 transition-colors hover:text-text"
                >
                  {runId.slice(0, 8)}
                </Link>
                {runFinished ? "" : " · still running"}
              </span>
            </span>
          </>
        }
      />
      <div className="auto-grid gap-3 [--auto-grid-min:9rem]">
        {corpusSummary(assistant.corpusStats).map((item) => (
          <Stat key={item.label} label={item.label} value={item.value} />
        ))}
        <Stat
          label="eval pass rate"
          value={passRateLabel(passRate)}
          {...(evals === null
            ? {}
            : { hint: `${String(evals.passed)} of ${String(evals.total)} cases` })}
        />
      </div>

      <div className="@container min-w-0">
        <div className="grid min-w-0 grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <section
            aria-label="Chat"
            className="card flex h-[min(46rem,calc(100dvh-10rem))] min-h-[30rem] min-w-0 flex-col overflow-hidden"
          >
            <AssistantChat
              endpoint={`/api/agents/${assistant.id}/chat`}
              assistantName={assistant.name}
              starterQuestions={assistant.starterQuestions}
              maxQuestion={maxQuestion}
              listenForCommands
            />
          </section>

          <aside className="flex min-w-0 flex-col gap-4">
            <div role="tablist" aria-label="Assistant details" className="tablist w-fit min-w-0">
              {PANELS.map((item, index) => (
                <button
                  key={item.id}
                  ref={(node) => {
                    tabs.current[item.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`agent-tab-${item.id}`}
                  aria-selected={panel === item.id}
                  aria-controls={`agent-panel-${item.id}`}
                  tabIndex={panel === item.id ? 0 : -1}
                  onClick={() => {
                    setPanel(item.id);
                  }}
                  onKeyDown={(event) => {
                    onTabKey(event, index);
                  }}
                  className="tab shrink-0 focus-visible:-outline-offset-2"
                >
                  {item.label}
                  {item.id === "gaps" && gaps !== null && gaps.gaps.length > 0 ? (
                    <span className="badge">{gaps.gaps.length}</span>
                  ) : null}
                </button>
              ))}
            </div>
            {PANELS.map((item) => (
              <div
                key={item.id}
                id={`agent-panel-${item.id}`}
                role="tabpanel"
                aria-labelledby={`agent-tab-${item.id}`}
                hidden={panel !== item.id}
                className="min-w-0 motion-safe:animate-fade-in"
              >
                {item.id === "embed" ? <EmbedPanel assistant={assistant} origin={origin} /> : null}
                {item.id === "evals" ? <EvalResults evals={evals} running={!runFinished} /> : null}
                {item.id === "gaps" ? <GapsList gaps={gaps} running={!runFinished} /> : null}
                {item.id === "settings" ? <SettingsPanel assistant={assistant} /> : null}
              </div>
            ))}
          </aside>
        </div>
      </div>
    </PageShell>
  );
}
