"use client";

import type { CheckResult, VersionView } from "@delegate/studio";
import { ArrowUpRight, Check, CircleAlert, CircleDashed, CircleMinus } from "lucide-react";
import Link from "next/link";

import { checksView, measuredText, resultTarget, STATUS_LABELS } from "@/lib/studio/checks-view";
import { diffManifests, type FileChange } from "@/lib/studio/compare";
import { formatBytes, shortHash } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { Chip, Eyebrow } from "../run/primitives";

const STATUS_ICON = {
  pass: Check,
  fail: CircleAlert,
  warn: CircleMinus,
  skipped: CircleDashed,
} as const;
const STATUS_COLOR = {
  pass: "text-success",
  fail: "text-danger",
  warn: "text-warning",
  skipped: "text-text-subtle",
} as const;

export interface Highlight {
  pageId: string;
  blockId: string | null;
}

function ResultRow({
  result,
  active,
  onHighlight,
}: {
  result: CheckResult;
  active: boolean;
  onHighlight: (target: Highlight) => void;
}) {
  const Icon = STATUS_ICON[result.status];
  const target = resultTarget(result);
  const measured = measuredText(result);
  const body = (
    <>
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", STATUS_COLOR[result.status])}
        aria-hidden="true"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="text-sm font-medium text-text">{result.title}</span>
          <span className="sr-only">{STATUS_LABELS[result.status]}</span>
        </span>
        {result.evidence === "" ? null : (
          <span className="text-xs text-text-muted text-pretty">{result.evidence}</span>
        )}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-2xs text-text-subtle">
          <span>{result.id}</span>
          {measured === null ? null : <span className="tabular">measured {measured}</span>}
          {target === null ? null : (
            <span>
              {target.pageId}
              {target.blockId === null ? "" : `/${target.blockId}`}
              {result.slot === undefined ? "" : `.${result.slot}`}
            </span>
          )}
        </span>
      </span>
      {result.status === "fail" ? <Chip tone="danger">{STATUS_LABELS.fail}</Chip> : null}
    </>
  );
  return (
    <li className="border-b border-border last:border-0">
      {target === null ? (
        <div className="flex gap-2.5 px-1 py-2.5">{body}</div>
      ) : (
        <button
          type="button"
          onClick={() => {
            onHighlight(target);
          }}
          aria-pressed={active}
          title="Show this block in the preview"
          className={cn(
            "flex w-full gap-2.5 rounded-md px-1 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
            active ? "bg-accent-soft" : "",
          )}
        >
          {body}
        </button>
      )}
    </li>
  );
}

export function ChecksTab({
  version,
  highlight,
  onHighlight,
}: {
  version: VersionView | null;
  highlight: Highlight | null;
  onHighlight: (target: Highlight) => void;
}) {
  const view = checksView(version?.report ?? null);
  if (view === null)
    return (
      <p className="text-sm text-text-muted">
        {version === null
          ? "Loading this version's report…"
          : "No check report was stored for this version."}
      </p>
    );
  const isActive = (result: CheckResult) =>
    highlight !== null &&
    result.pageId === highlight.pageId &&
    (result.blockId ?? null) === highlight.blockId;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {view.label === null ? null : (
          <span className="text-md font-medium tabular">{view.label.text}</span>
        )}
        <Chip tone={view.gate === "pass" ? "success" : "danger"}>
          gate {view.gate === "pass" ? "passes" : "fails"}
        </Chip>
        {view.round > 0 ? (
          <Chip>
            after {view.round} fix round{view.round === 1 ? "" : "s"}
          </Chip>
        ) : null}
      </div>
      <section aria-labelledby="checks-static" className="flex flex-col gap-1">
        <h3 id="checks-static">
          <Eyebrow>Checked by Delegate on the exact files</Eyebrow>
        </h3>
        <ul>
          {view.staticResults.map((result, index) => (
            <ResultRow
              key={`${result.id}-${String(index)}`}
              result={result}
              active={isActive(result)}
              onHighlight={onHighlight}
            />
          ))}
        </ul>
      </section>
      <section aria-labelledby="checks-browser" className="flex flex-col gap-1">
        <h3 id="checks-browser" className="flex items-center gap-2">
          <Eyebrow>{view.browser.badge}</Eyebrow>
        </h3>
        <p className="text-xs text-text-muted text-pretty">{view.browser.body}</p>
        {view.browserResults.length === 0 ? (
          <p className="text-xs text-text-subtle">
            {view.browser.reported
              ? "Your browser reported no results."
              : "Your browser has not reported yet."}
          </p>
        ) : (
          <ul>
            {view.browserResults.map((result, index) => (
              <ResultRow
                key={`${result.id}-${String(index)}`}
                result={result}
                active={isActive(result)}
                onHighlight={onHighlight}
              />
            ))}
          </ul>
        )}
      </section>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-border pt-3 font-mono text-2xs text-text-subtle">
        <dt>spec</dt>
        <dd className="truncate" title={view.hashes.specHash}>
          {shortHash(view.hashes.specHash)}
        </dd>
        <dt>output</dt>
        <dd className="truncate" title={view.hashes.outputHash}>
          {shortHash(view.hashes.outputHash)}
        </dd>
      </dl>
    </div>
  );
}

const CHANGE_TONE: Record<FileChange["kind"], "neutral" | "success" | "warning" | "danger"> = {
  same: "neutral",
  added: "success",
  changed: "warning",
  removed: "danger",
};

export function FilesTab({
  version,
  parent,
}: {
  version: VersionView | null;
  parent: VersionView | null | "none";
}) {
  if (version === null) return <p className="text-sm text-text-muted">Loading the manifest…</p>;
  const { manifest } = version;
  const changes = diffManifests(
    parent === "none" || parent === null ? null : parent.manifest,
    manifest,
  );
  const parentNumber = parent === "none" || parent === null ? null : parent.version.number;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">
        {manifest.files.length} files · {formatBytes(manifest.totalBytes)} · kit{" "}
        {manifest.kitVersion}
        {parentNumber === null
          ? parent === "none"
            ? " · first version"
            : " · loading the parent"
          : ` · compared with v${String(parentNumber)}`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">Files served by this version</caption>
          <thead>
            <tr className="border-b border-border text-text-subtle">
              <th scope="col" className="py-1.5 pr-2 font-medium">
                Path
              </th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">
                Size
              </th>
              <th scope="col" className="py-1.5 pr-2 font-medium">
                SHA-256
              </th>
              <th scope="col" className="py-1.5 font-medium">
                <span className="sr-only">Change</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => (
              <tr
                key={change.path}
                className={cn(
                  "border-b border-border last:border-0",
                  change.kind === "removed" ? "text-text-subtle line-through" : "",
                )}
              >
                <td className="max-w-[12rem] truncate py-1.5 pr-2 font-mono" title={change.path}>
                  {change.path}
                </td>
                <td className="py-1.5 pr-2 text-right font-mono tabular whitespace-nowrap">
                  {change.kind === "removed"
                    ? formatBytes(change.previousBytes ?? 0)
                    : formatBytes(change.bytes)}
                </td>
                <td
                  className="py-1.5 pr-2 font-mono text-text-muted"
                  title={change.sha256 || (change.previousSha256 ?? "")}
                >
                  {shortHash(change.sha256 || (change.previousSha256 ?? ""))}
                </td>
                <td className="py-1.5">
                  {change.kind === "same" ? null : (
                    <Chip tone={CHANGE_TONE[change.kind]}>{change.kind}</Chip>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-border pt-3 font-mono text-2xs text-text-subtle">
        <dt>output hash</dt>
        <dd className="truncate" title={manifest.outputHash}>
          {manifest.outputHash}
        </dd>
        <dt>executable</dt>
        <dd>{manifest.executable.map((entry) => entry.path).join(", ") || "none"}</dd>
      </dl>
    </div>
  );
}

export function TraceTab({
  version,
  activeRunId,
}: {
  version: VersionView | null;
  activeRunId: string | null;
}) {
  const runs = [
    ...(activeRunId === null ? [] : [{ id: activeRunId, label: "The build running now" }]),
    ...(version === null
      ? []
      : [
          {
            id: version.version.runId,
            label: `The run that made v${String(version.version.number)}`,
          },
        ]),
  ];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted text-pretty">
        Every build and change is an ordinary run: its event log is the source of truth, with the
        trace, replay and compare.
      </p>
      <ul className="flex flex-col gap-2">
        {runs.map((run) => (
          <li
            key={`${run.id}-${run.label}`}
            className="flex flex-col gap-1.5 rounded-lg border border-border px-3 py-2.5"
          >
            <span className="text-sm font-medium">{run.label}</span>
            <span className="font-mono text-2xs text-text-subtle">{run.id}</span>
            <span className="flex gap-3 text-xs">
              <Link
                href={`/runs/${run.id}`}
                className="inline-flex items-center gap-1 text-text underline-offset-4 hover:underline"
              >
                Run page <ArrowUpRight className="size-3" aria-hidden="true" />
              </Link>
              <Link
                href={`/runs/${run.id}/trace`}
                className="inline-flex items-center gap-1 text-text underline-offset-4 hover:underline"
              >
                Trace <ArrowUpRight className="size-3" aria-hidden="true" />
              </Link>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
