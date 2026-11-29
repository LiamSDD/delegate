"use client";

import { policyLabel } from "@delegate/policy/display";
import { ArrowLeft, GitFork, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { useNow } from "@/components/run/primitives";
import { useRunStream } from "@/components/run/use-run-stream";
import { EmptyState, PageHeader, PageShell, Stat } from "@/components/ui/page";
import {
  isFeatureMission,
  isForkableMission,
  missionLabel,
  STUDIO_FORK_REFUSAL,
} from "@/lib/m2-contract";
import { forkRun } from "@/lib/runs/fork";
import { costLabel, formatDuration, formatTokens } from "@/lib/runs/run-view";
import { buildTrace, type SpanKind, type TraceSpan } from "@/lib/runs/trace";
import { cn } from "@/lib/utils";

const KIND_STYLE: Record<SpanKind, { bar: string; dot: string; label: string }> = {
  run: { bar: "bg-text-subtle/50", dot: "bg-text-subtle", label: "run" },
  step: { bar: "bg-accent/35", dot: "bg-accent", label: "step" },
  agent: { bar: "bg-accent/70", dot: "bg-accent", label: "agent" },
  model: { bar: "bg-success/70", dot: "bg-success", label: "model call" },
  tool: { bar: "bg-text-muted/60", dot: "bg-text-muted", label: "tool call" },
  policy: { bar: "bg-success", dot: "bg-success", label: "policy" },
  critic: { bar: "bg-warning", dot: "bg-warning", label: "critic" },
};

function spanTone(span: TraceSpan): string {
  if (span.status === "error" || span.status === "denied") return "bg-danger";
  if (span.status === "flagged") return "bg-warning";
  return KIND_STYLE[span.kind].bar;
}

const GRID = "grid grid-cols-[minmax(9.5rem,32%)_minmax(13rem,1fr)_4.5rem]";
const NAME_CELL = "sticky left-0 z-10 flex min-w-0 items-center border-r border-border";

function ticks(durationMs: number): number[] {
  return [0, 0.25, 0.5, 0.75, 1].map((fraction) => fraction * durationMs);
}

function Detail({ label, value }: { label: string; value: string | number | undefined }) {
  if (value === undefined) return null;
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd className="min-w-0 text-right break-words text-text tabular">{value}</dd>
    </div>
  );
}

const STEP_SPAN = /^step:(.+)$/;

function SpanFork({
  runId,
  span,
  missionId,
  finished,
}: {
  runId: string;
  span: TraceSpan;
  missionId: string;
  finished: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const stepId = STEP_SPAN.exec(span.id)?.[1];
  if (stepId === undefined) return null;
  if (isFeatureMission(missionId))
    return (
      <div className="border-t border-border bg-surface-2/50 px-4 py-3 text-xs text-text-subtle">
        {STUDIO_FORK_REFUSAL}
      </div>
    );
  if (!isForkableMission(missionId)) return null;
  if (!finished)
    return (
      <div className="border-t border-border bg-surface-2/50 px-4 py-3 text-xs text-text-subtle">
        You can fork a new run from this step once this run has finished.
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border bg-surface-2/50 px-4 py-3">
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={state.busy}
        onClick={() => {
          setState({ busy: true, error: null });
          void forkRun(runId, { stepId }).then((result) => {
            if (result.ok) {
              router.push(`/runs/${result.runId}`);
              return;
            }
            setState({ busy: false, error: result.message });
          });
        }}
      >
        {state.busy ? (
          <RefreshCw className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <GitFork className="size-3.5" aria-hidden="true" />
        )}
        {state.busy ? "Forking…" : "Fork from here"}
      </button>
      {state.error === null ? (
        <span className="text-xs text-text-subtle">
          Reuses the steps before this one and runs the rest again in a new run.
        </span>
      ) : (
        <span role="alert" className="text-xs text-danger">
          {state.error}
        </span>
      )}
    </div>
  );
}

function SpanDrawer({
  span,
  onClose,
  runId,
  missionId,
  finished,
}: {
  span: TraceSpan;
  onClose: () => void;
  runId: string;
  missionId: string;
  finished: boolean;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, [span.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  const instant = span.startMs === span.endMs;
  const { attrs } = span;
  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="span-title"
      className="card flex min-w-0 flex-col overflow-hidden motion-safe:animate-card-in @5xl:sticky @5xl:top-[calc(var(--shell-top)+1.5rem)] @5xl:max-h-[calc(100dvh-3rem)]"
    >
      <div className="flex items-start gap-3 border-b border-border py-3 pr-2 pl-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1">
          <span className="flex items-center gap-2 eyebrow">
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", KIND_STYLE[span.kind].dot)}
            />
            {KIND_STYLE[span.kind].label}
          </span>
          <h2 id="span-title" className="text-base font-medium break-words text-text">
            {span.name}
          </h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close span details"
          className="btn btn-ghost btn-icon btn-sm"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <dl className="card-muted divide-y divide-border px-3 text-sm">
          <Detail label="Status" value={span.status} />
          <Detail label="Start" value={`+${formatDuration(span.startMs)}`} />
          <Detail
            label={instant ? "Instant" : "Latency"}
            value={instant ? "decision" : formatDuration(span.endMs - span.startMs)}
          />
          <Detail label="Provider" value={attrs.provider} />
          <Detail label="Model" value={attrs.model} />
          <Detail label="Role" value={attrs.role} />
          <Detail label="Model role" value={attrs.modelRole} />
          <Detail label="Tool" value={attrs.tool} />
          <Detail
            label="Policy"
            value={attrs.policyId === undefined ? undefined : policyLabel(attrs.policyId)}
          />
          <Detail label="Decision" value={attrs.decision} />
          <Detail label="Severity" value={attrs.severity} />
          <Detail label="Category" value={attrs.category} />
          <Detail
            label="Tokens in / out"
            value={
              attrs.inputTokens === undefined
                ? undefined
                : `${formatTokens(attrs.inputTokens)} / ${formatTokens(attrs.outputTokens ?? 0)}`
            }
          />
          <Detail
            label="Cached"
            value={
              attrs.cacheReadTokens === undefined ? undefined : formatTokens(attrs.cacheReadTokens)
            }
          />
          <Detail
            label="Cost"
            value={
              attrs.costMicroUsd === undefined
                ? undefined
                : costLabel(attrs.costMicroUsd, []).amount
            }
          />
        </dl>
        {attrs.inferredStart === true ? (
          <p className="text-xs text-text-subtle">
            Model-call start is inferred from the previous event in the same lane; the end is when
            usage was reported.
          </p>
        ) : null}
        <section className="flex flex-col gap-1.5">
          <h3 className="eyebrow">Input summary</h3>
          <pre className="code-block max-h-64 overflow-auto break-words whitespace-pre-wrap">
            {span.input ?? "Not recorded for this span."}
          </pre>
        </section>
        <section className="flex flex-col gap-1.5">
          <h3 className="eyebrow">Output summary</h3>
          <pre className="code-block max-h-64 overflow-auto break-words whitespace-pre-wrap">
            {span.output ?? "Not recorded for this span."}
          </pre>
        </section>
        <p className="text-xs text-text-subtle">
          Summaries come from the run&apos;s event log, which stores redacted summaries only. Raw
          page text and prompts are never written to events.
        </p>
      </div>
      <SpanFork runId={runId} span={span} missionId={missionId} finished={finished} />
    </aside>
  );
}

export function TraceView({
  runId,
  target,
  missionId,
}: {
  runId: string;
  target: string | null;
  missionId: string;
}) {
  const { events, stream } = useRunStream(runId);
  const terminal = events.some(
    (event) => event.type === "run.completed" || event.type === "run.failed",
  );
  const now = useNow(!terminal && events.length > 0, 500);
  const trace = useMemo(() => buildTrace(events, now), [events, now]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = trace.spans.find((span) => span.id === selectedId) ?? null;
  const duration = Math.max(trace.durationMs, 1);
  const run = trace.spans[0];
  const models = [
    ...new Set(
      trace.spans.flatMap((span) =>
        span.kind === "model" && span.attrs.model !== undefined ? [span.attrs.model] : [],
      ),
    ),
  ];

  if (stream.phase === "not_found") {
    return (
      <PageShell width="narrow">
        <PageHeader
          eyebrow="Trace · 404"
          title="This run is not available"
          actions={
            <Link href="/runs" className="btn btn-secondary">
              Your runs
            </Link>
          }
        />
      </PageShell>
    );
  }

  const stats: [string, string, string | undefined][] = [
    ["Duration", formatDuration(trace.durationMs), terminal ? "Wall clock" : "So far"],
    ["Spans", String(trace.spans.length), undefined],
    [
      "Tokens in / out",
      `${formatTokens(run?.attrs.inputTokens ?? 0)} / ${formatTokens(run?.attrs.outputTokens ?? 0)}`,
      undefined,
    ],
    ["Cost", costLabel(run?.attrs.costMicroUsd ?? 0, []).amount, undefined],
  ];

  return (
    <PageShell width="wide">
      <PageHeader
        eyebrow={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              href={`/runs/${runId}`}
              className="inline-flex items-center gap-1 text-text-muted transition-colors hover:text-text"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Run
            </Link>
            <span aria-hidden="true">/</span>
            <span className="min-w-0 truncate">{missionLabel(missionId)}</span>
          </span>
        }
        title={
          <>
            {target ?? "run"} <span className="text-text-subtle">· trace</span>
          </>
        }
        actions={
          terminal ? undefined : (
            <span className="badge badge-accent">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
              />
              live
            </span>
          )
        }
      />

      <div className="@container">
        <div className="stagger grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-5">
          {stats.map(([label, value, hint]) => (
            <Stat key={label} label={label} value={value} hint={hint} />
          ))}
          <Stat
            label="Models"
            value={models.length === 0 ? (terminal ? "none" : "none yet") : String(models.length)}
            hint={
              models.length === 0 ? undefined : (
                <span className="font-mono break-all">{models.join(", ")}</span>
              )
            }
            className="col-span-2 @4xl:col-span-1"
          />
        </div>
      </div>

      <div className="@container min-w-0">
        <div
          className={cn(
            "grid grid-cols-1 items-start gap-4",
            selected !== null && "@5xl:grid-cols-[minmax(0,1fr)_24rem]",
          )}
        >
          <div className="flex min-w-0 flex-col gap-3">
            {trace.spans.length === 0 ? (
              stream.phase === "connecting" || stream.phase === "replaying" ? (
                <div className="card overflow-hidden">
                  <p className="border-b border-border bg-surface-2 px-3 py-2.5 text-xs text-text-subtle">
                    Loading the event log…
                  </p>
                  {[40, 28, 34, 22, 30].map((width, row) => (
                    <div
                      key={row}
                      aria-hidden="true"
                      className="grid grid-cols-[minmax(0,32%)_minmax(0,1fr)_4rem] items-center gap-3 border-b border-border/60 px-3 py-3 last:border-b-0"
                    >
                      <span
                        className="skeleton block h-3"
                        style={{ width: `${String(width + 30)}%` }}
                      />
                      <span
                        className="skeleton block h-2.5"
                        style={{ marginLeft: `${String(row * 9)}%`, width: `${String(width)}%` }}
                      />
                      <span className="skeleton ml-auto block h-3 w-10" />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No spans yet"
                  description="Spans appear here as the run writes events to its log."
                />
              )
            ) : (
              <div className="card overflow-hidden">
                <div className="relative overflow-x-auto">
                  <div className="min-w-[34rem]">
                    <div
                      className={cn(
                        GRID,
                        "items-stretch border-b border-border bg-surface-2 text-xs text-text-subtle tabular",
                      )}
                    >
                      <span className={cn(NAME_CELL, "bg-surface-2 px-3 py-2.5")}>Span</span>
                      <span className="relative mx-3 h-4 self-center">
                        {ticks(duration).map((tick, index) => (
                          <span
                            key={tick}
                            className={cn(
                              "absolute whitespace-nowrap",
                              index === 4
                                ? "-translate-x-full"
                                : index === 0
                                  ? ""
                                  : "-translate-x-1/2",
                              index === 1 || index === 3 ? "hidden @3xl:inline" : "",
                            )}
                            style={{ left: `${(tick / duration) * 100}%` }}
                          >
                            {formatDuration(tick)}
                          </span>
                        ))}
                      </span>
                      <span className="self-center pr-3 text-right">Latency</span>
                    </div>
                    <ol role="tree" aria-label="Trace spans">
                      {trace.spans.map((span) => {
                        const left = (span.startMs / duration) * 100;
                        const width = ((span.endMs - span.startMs) / duration) * 100;
                        const instant = span.startMs === span.endMs;
                        const active = span.id === selectedId;
                        return (
                          <li
                            key={span.id}
                            className="border-b border-border/60 last:border-b-0"
                            role="treeitem"
                            aria-level={span.depth + 1}
                            aria-selected={active}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(active ? null : span.id);
                              }}
                              className={cn(
                                GRID,
                                "group w-full items-stretch text-left transition-colors",
                                active ? "bg-accent-soft" : "hover:bg-surface-2",
                              )}
                            >
                              <span
                                className={cn(
                                  NAME_CELL,
                                  "gap-2 py-2 pr-3 transition-colors",
                                  active ? "bg-accent-soft" : "bg-surface group-hover:bg-surface-2",
                                )}
                                style={{ paddingLeft: `${0.75 + span.depth * 0.875}rem` }}
                              >
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    KIND_STYLE[span.kind].dot,
                                  )}
                                />
                                <span
                                  className={cn(
                                    "truncate text-sm",
                                    active ? "font-medium text-text" : "text-text",
                                  )}
                                >
                                  {span.name}
                                </span>
                                {span.attrs.inputTokens !== undefined && span.kind === "model" ? (
                                  <span className="ml-auto hidden shrink-0 text-xs text-text-subtle tabular @4xl:inline">
                                    {formatTokens(span.attrs.inputTokens)}→
                                    {formatTokens(span.attrs.outputTokens ?? 0)}
                                  </span>
                                ) : null}
                              </span>
                              <span className="relative mx-3 h-9">
                                {[0.25, 0.5, 0.75].map((fraction) => (
                                  <span
                                    key={fraction}
                                    aria-hidden="true"
                                    className="absolute inset-y-0 w-px bg-border/60"
                                    style={{ left: `${fraction * 100}%` }}
                                  />
                                ))}
                                {instant ? (
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      "absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45",
                                      spanTone(span),
                                    )}
                                    style={{ left: `${left}%` }}
                                  />
                                ) : (
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      "absolute top-1/2 h-3 -translate-y-1/2 rounded-xs",
                                      spanTone(span),
                                      span.status === "running" && "motion-safe:animate-pulse",
                                    )}
                                    style={{ left: `${left}%`, width: `max(2px, ${width}%)` }}
                                  />
                                )}
                              </span>
                              <span className="self-center pr-3 text-right text-xs text-text-muted tabular">
                                {instant ? "·" : formatDuration(span.endMs - span.startMs)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <ul
                aria-label="Span kinds"
                className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-muted"
              >
                {(Object.keys(KIND_STYLE) as SpanKind[]).map((kind) => (
                  <li key={kind} className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn("h-2 w-3 shrink-0 rounded-xs", KIND_STYLE[kind].bar)}
                    />
                    {KIND_STYLE[kind].label}
                  </li>
                ))}
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 shrink-0 rotate-45 bg-text-subtle" />
                  instant decision
                </li>
              </ul>
              <p className="max-w-3xl text-xs text-text-subtle">
                Built from the run&apos;s event log in the OpenTelemetry GenAI shape: run, steps,
                sub-agents, model calls, tool calls, policy decisions and critic flags. Diamonds are
                instant decisions.
              </p>
            </div>
          </div>
          {selected === null ? null : (
            <SpanDrawer
              span={selected}
              runId={runId}
              missionId={missionId}
              finished={terminal}
              onClose={() => {
                setSelectedId(null);
              }}
            />
          )}
        </div>
      </div>
    </PageShell>
  );
}
