"use client";

import type { Version, VersionView } from "@delegate/studio";
import { useEffect, useId, useRef, useState } from "react";

import type { RunUsage, StudioClient } from "@/lib/studio/api-client";
import { checkDeltas, diffSpecs, type BlockChange, type CheckDelta } from "@/lib/studio/compare";
import { checksLabel } from "@/lib/studio/labels";
import { PreviewFrame } from "../studio-preview/preview-frame";
import { badgeClass } from "./notice";

type UsageState = { kind: "loading" } | { kind: "ready"; usage: RunUsage } | { kind: "unknown" };

function useRunUsage(client: StudioClient, version: Version | undefined): UsageState {
  const [state, setState] = useState<Record<string, UsageState>>({});
  const asked = useRef(new Set<string>());
  const runId = version?.runId;
  useEffect(() => {
    if (runId === undefined || asked.current.has(runId)) return;
    asked.current.add(runId);
    void client.runUsage(runId).then((result) => {
      setState((current) => ({
        ...current,
        [runId]: result.ok ? { kind: "ready", usage: result.data } : { kind: "unknown" },
      }));
    });
  }, [client, runId]);
  return runId === undefined ? { kind: "unknown" } : (state[runId] ?? { kind: "loading" });
}

function usageText(
  version: Version | undefined,
  state: UsageState,
): { calls: string; tokens: string } {
  if (version === undefined) return { calls: "—", tokens: "—" };
  if (version.status === "scaffold") return { calls: "0 (scaffold, no model)", tokens: "0" };
  if (state.kind === "loading") return { calls: "loading…", tokens: "loading…" };
  if (state.kind === "unknown") return { calls: "not available", tokens: "not available" };
  const artifact = state.usage.artifact;
  if (artifact !== null && artifact.versionId === version.id)
    return {
      calls: artifact.usage.modelCalls.toLocaleString("en-GB"),
      tokens: artifact.usage.tokens.toLocaleString("en-GB"),
    };
  return {
    calls: "not recorded",
    tokens: `${state.usage.tokens.toLocaleString("en-GB")} for the run`,
  };
}

const KIND_TONE: Record<
  BlockChange["kind"],
  "neutral" | "success" | "warning" | "danger" | "accent"
> = {
  added: "success",
  removed: "danger",
  edited: "warning",
  moved: "accent",
  unchanged: "neutral",
};

const DELTA_TONE: Record<CheckDelta["change"], "neutral" | "success" | "danger" | "warning"> = {
  fixed: "success",
  broke: "danger",
  changed: "warning",
  new: "neutral",
  gone: "neutral",
  same: "neutral",
};

function VersionPicker({
  label,
  versions,
  value,
  onChange,
}: {
  label: string;
  versions: readonly Version[];
  value: string;
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 @2xl:flex-none">
      <label htmlFor={id} className="w-9 shrink-0 text-xs text-text-subtle @2xl:w-auto">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="field h-8 w-auto min-w-0 flex-1 px-2 text-xs @2xl:max-w-60 @2xl:flex-none"
      >
        {versions.map((version) => (
          <option key={version.id} value={version.id}>
            v{version.number} · {version.label.slice(0, 40)}
          </option>
        ))}
      </select>
    </span>
  );
}

export function CompareView({
  client,
  versions,
  initial,
  load,
  ensure,
  width,
  onClose,
}: {
  client: StudioClient;
  versions: readonly Version[];
  initial: { from: string; to: string };
  load: (versionId: string) => VersionView | null;
  ensure: (versionId: string) => void;
  width: "phone" | "tablet" | "desktop";
  onClose: () => void;
}) {
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  useEffect(() => {
    ensure(from);
    ensure(to);
  }, [ensure, from, to]);
  const a = load(from);
  const b = load(to);
  const versionA = versions.find((version) => version.id === from);
  const versionB = versions.find((version) => version.id === to);
  const usageA = usageText(versionA, useRunUsage(client, versionA));
  const usageB = usageText(versionB, useRunUsage(client, versionB));
  const diff = a === null || b === null ? null : diffSpecs(a.spec, b.spec);
  const deltas =
    a === null || b === null
      ? []
      : checkDeltas(a.report, b.report).filter((delta) => delta.change !== "same");
  const changed = diff?.blocks.filter((block) => block.kind !== "unchanged") ?? [];

  return (
    <section
      aria-labelledby="compare-heading"
      className="@container flex h-full min-h-0 animate-fade-in flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        <h2 id="compare-heading" className="title-card mr-auto @2xl:mr-0">
          Compare versions
        </h2>
        <button
          type="button"
          className="btn btn-secondary btn-sm @2xl:order-last @2xl:ml-auto"
          onClick={onClose}
        >
          Close
        </button>
        <div className="flex w-full min-w-0 flex-col gap-2 @md:flex-row @2xl:w-auto">
          <VersionPicker label="From" versions={versions} value={from} onChange={setFrom} />
          <VersionPicker label="To" versions={versions} value={to} onChange={setTo} />
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto overscroll-contain p-4 @md:p-6 @5xl:p-8">
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          {[
            { view: a, version: versionA },
            { view: b, version: versionB },
          ].map(({ view, version }, index) => (
            <figure key={index} className="flex min-w-0 flex-col gap-2">
              <figcaption className="flex min-w-0 items-center gap-2 text-sm">
                <span className="badge shrink-0">v{version?.number ?? "?"}</span>
                <span className="truncate text-text-muted">{version?.label}</span>
              </figcaption>
              <div className="h-88 overflow-hidden rounded-lg border border-border bg-surface-2 shadow-xs @4xl:h-112">
                <PreviewFrame
                  source={view === null ? null : { mode: "preview", bundle: view.preview }}
                  path="/"
                  width={width}
                  selectable={false}
                  className="rounded-none border-0"
                />
              </div>
            </figure>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-8 @3xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <section aria-labelledby="compare-blocks" className="flex min-w-0 flex-col gap-2">
            <h3 id="compare-blocks" className="eyebrow">
              Changes by block
            </h3>
            {diff === null ? (
              <div className="card flex flex-col divide-y divide-border" aria-hidden="true">
                {[0, 1, 2].map((row) => (
                  <span key={row} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="skeleton h-5 w-14" />
                    <span className="skeleton h-3 w-40 max-w-full" />
                  </span>
                ))}
              </div>
            ) : changed.length === 0 && diff.theme.length === 0 ? (
              <p className="card-muted px-3 py-2.5 text-sm text-text-muted">
                The two versions have the same blocks.
              </p>
            ) : (
              <ul className="card stagger flex flex-col divide-y divide-border">
                {diff.theme.map((entry) => (
                  <li
                    key={entry.key}
                    className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 text-sm"
                  >
                    <span className={badgeClass("warning")}>theme</span>
                    <span className="font-mono text-xs">{entry.key}</span>
                    <span className="min-w-0 break-words text-text-muted">
                      {entry.from ?? "none"} → {entry.to ?? "none"}
                    </span>
                  </li>
                ))}
                {changed.map((block) => (
                  <li
                    key={`${block.pageId}/${block.blockId}`}
                    className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 text-sm"
                  >
                    <span className={badgeClass(KIND_TONE[block.kind])}>{block.kind}</span>
                    <span className="min-w-0 break-words">
                      {block.pageTitle} / <span className="font-mono text-xs">{block.blockId}</span>
                    </span>
                    {block.kind === "edited" && block.slots.length > 0 ? (
                      <span className="text-xs text-text-muted">{block.slots.join(", ")}</span>
                    ) : null}
                    {block.from !== null &&
                    block.to !== null &&
                    block.from.source !== block.to.source ? (
                      <span className="text-xs text-text-muted">
                        by {block.from.source === "default" ? "code" : block.from.source} →{" "}
                        {block.to.source === "default" ? "code" : block.to.source}
                      </span>
                    ) : null}
                    {block.kind === "moved" && block.from !== null && block.to !== null ? (
                      <span className="text-xs text-text-subtle tabular">
                        #{block.from.index + 1} → #{block.to.index + 1}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {diff === null ? <p className="sr-only">Loading both versions…</p> : null}
          </section>
          <div className="flex min-w-0 flex-col gap-6">
            <section aria-labelledby="compare-checks" className="flex flex-col gap-2">
              <h3 id="compare-checks" className="eyebrow">
                Checks
              </h3>
              <p className="text-sm tabular">
                {checksLabel(versionA?.checks ?? null)?.text ?? "not run"} →{" "}
                {checksLabel(versionB?.checks ?? null)?.text ?? "not run"}
              </p>
              {deltas.length === 0 ? null : (
                <ul className="card stagger flex flex-col divide-y divide-border">
                  {deltas.map((delta) => (
                    <li
                      key={delta.id}
                      className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs"
                    >
                      <span className={badgeClass(DELTA_TONE[delta.change])}>{delta.change}</span>
                      <span className="min-w-0 flex-1 truncate">{delta.title}</span>
                      <span className="shrink-0 text-text-subtle tabular">
                        {delta.from ?? "–"} → {delta.to ?? "–"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="compare-usage" className="flex flex-col gap-2">
              <h3 id="compare-usage" className="eyebrow">
                Model calls and tokens
              </h3>
              <div className="table-wrap">
                <table className="table-ui text-xs">
                  <caption className="sr-only">Calls and tokens of each version&apos;s run</caption>
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="sr-only">Measure</span>
                      </th>
                      <th scope="col">v{versionA?.number ?? "?"}</th>
                      <th scope="col">v{versionB?.number ?? "?"}</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    <tr>
                      <th scope="row" className="font-normal text-text-muted">
                        Calls
                      </th>
                      <td>{usageA.calls}</td>
                      <td>{usageB.calls}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="font-normal text-text-muted">
                        Tokens
                      </th>
                      <td>{usageA.tokens}</td>
                      <td>{usageB.tokens}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
