"use client";

import type { CheckResult, VersionView } from "@delegate/studio";
import { Check, CircleAlert, CircleDashed, CircleMinus } from "lucide-react";
import Link from "next/link";

import { checksView, measuredText, resultTarget, STATUS_LABELS } from "@/lib/studio/checks-view";
import { diffManifests, type FileChange } from "@/lib/studio/compare";
import { formatBytes, shortHash } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { badgeClass } from "./notice";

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
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-baseline gap-2">
          <span className="text-sm font-medium break-words text-text">{result.title}</span>
          <span className="sr-only">{STATUS_LABELS[result.status]}</span>
        </span>
        {result.evidence === "" ? null : (
          <span className="text-xs break-words text-text-muted text-pretty">{result.evidence}</span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-subtle">
          <span className="font-mono break-all">{result.id}</span>
          {measured === null ? null : <span className="tabular">measured {measured}</span>}
          {target === null ? null : (
            <span className="font-mono break-all">
              {target.pageId}
              {target.blockId === null ? "" : `/${target.blockId}`}
              {result.slot === undefined ? "" : `.${result.slot}`}
            </span>
          )}
        </span>
      </span>
      {result.status === "fail" ? (
        <span className={badgeClass("danger")}>{STATUS_LABELS.fail}</span>
      ) : null}
    </>
  );
  return (
    <li className="min-w-0">
      {target === null ? (
        <div className="flex gap-3 px-3 py-3">{body}</div>
      ) : (
        <button
          type="button"
          onClick={() => {
            onHighlight(target);
          }}
          aria-pressed={active}
          title="Show this block in the preview"
          className={cn(
            "flex w-full gap-3 px-3 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2",
            active ? "bg-accent-soft hover:bg-accent-soft" : "",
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
      <p className="card-muted px-3 py-2.5 text-sm text-text-muted">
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
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        {view.label === null ? null : (
          <span className="title-section tabular">{view.label.text}</span>
        )}
        <span className={badgeClass(view.gate === "pass" ? "success" : "danger")}>
          gate {view.gate === "pass" ? "passes" : "fails"}
        </span>
        {view.round > 0 ? (
          <span className={badgeClass()}>
            after {view.round} fix round{view.round === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>
      <section aria-labelledby="checks-static" className="flex flex-col gap-2">
        <h3 id="checks-static" className="eyebrow">
          Checked by Delegate on the exact files
        </h3>
        <ul className="card stagger flex flex-col divide-y divide-border overflow-hidden">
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
      <section aria-labelledby="checks-browser" className="flex flex-col gap-2">
        <h3 id="checks-browser" className="eyebrow">
          {view.browser.badge}
        </h3>
        <p className="text-xs text-text-muted text-pretty">{view.browser.body}</p>
        {view.browserResults.length === 0 ? (
          <p className="text-xs text-text-subtle">
            {view.browser.reported
              ? "Your browser reported no results."
              : "Your browser has not reported yet."}
          </p>
        ) : (
          <ul className="card stagger flex flex-col divide-y divide-border overflow-hidden">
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
      <dl className="code-block grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-text-subtle">
        <dt>spec</dt>
        <dd className="truncate text-text" title={view.hashes.specHash}>
          {shortHash(view.hashes.specHash)}
        </dd>
        <dt>output</dt>
        <dd className="truncate text-text" title={view.hashes.outputHash}>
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
  if (version === null)
    return <p className="card-muted px-3 py-2.5 text-sm text-text-muted">Loading the manifest…</p>;
  const { manifest } = version;
  const changes = diffManifests(
    parent === "none" || parent === null ? null : parent.manifest,
    manifest,
  );
  const parentNumber = parent === "none" || parent === null ? null : parent.version.number;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-xs text-text-subtle tabular">
        {manifest.files.length} files · {formatBytes(manifest.totalBytes)} · kit{" "}
        {manifest.kitVersion}
        {parentNumber === null
          ? parent === "none"
            ? " · first version"
            : " · loading the parent"
          : ` · compared with v${String(parentNumber)}`}
      </p>
      <div className="table-wrap">
        <table className="table-ui text-xs">
          <caption className="sr-only">Files served by this version</caption>
          <thead>
            <tr>
              <th scope="col">Path</th>
              <th scope="col" className="text-right">
                Size
              </th>
              <th scope="col">SHA-256</th>
              <th scope="col">
                <span className="sr-only">Change</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => (
              <tr
                key={change.path}
                className={change.kind === "removed" ? "text-text-subtle line-through" : undefined}
              >
                <td
                  className="max-w-48 truncate py-2 font-mono text-text @2xl:max-w-md"
                  title={change.path}
                >
                  {change.path}
                </td>
                <td className="py-2 text-right tabular whitespace-nowrap">
                  {change.kind === "removed"
                    ? formatBytes(change.previousBytes ?? 0)
                    : formatBytes(change.bytes)}
                </td>
                <td
                  className="py-2 font-mono text-text-muted"
                  title={change.sha256 || (change.previousSha256 ?? "")}
                >
                  {shortHash(change.sha256 || (change.previousSha256 ?? ""))}
                </td>
                <td className="py-2">
                  {change.kind === "same" ? null : (
                    <span className={badgeClass(CHANGE_TONE[change.kind])}>{change.kind}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="code-block grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-text-subtle">
        <dt className="font-sans">Output hash</dt>
        <dd className="truncate text-text" title={manifest.outputHash}>
          {manifest.outputHash}
        </dd>
        <dt className="font-sans">Executable</dt>
        <dd className="break-all text-text">
          {manifest.executable.map((entry) => entry.path).join(", ") || "none"}
        </dd>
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
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-sm text-text-muted text-pretty">
        Every build and every change is recorded as a run. Its run page replays the event log; its
        trace shows each model and tool call with timings.
      </p>
      <ul className="stagger flex flex-col gap-3">
        {runs.map((run) => (
          <li key={`${run.id}-${run.label}`} className="card flex min-w-0 flex-col gap-2 p-3.5">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="title-card">{run.label}</span>
              <span className="font-mono text-2xs break-all text-text-subtle">{run.id}</span>
            </span>
            <span className="flex flex-wrap gap-1.5">
              <Link href={`/runs/${run.id}`} className="btn btn-secondary btn-xs">
                Run page
              </Link>
              <Link href={`/runs/${run.id}/trace`} className="btn btn-secondary btn-xs">
                Trace
              </Link>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
