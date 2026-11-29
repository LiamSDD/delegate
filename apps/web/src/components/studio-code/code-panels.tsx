"use client";

import { STUDIO_CODE_COPY, type SandboxUsage } from "@delegate/studio";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import type { CodeOutputKind, CodeWorkspace, SourcedCodeFile } from "@/lib/studio-code/client";
import type { CodeThreadEntry } from "@/lib/studio-code/thread";
import {
  FRAME_PERMISSIONS,
  FRAME_REFERRER_POLICY,
  FRAME_SANDBOX,
  FRAME_WIDTHS,
} from "@/lib/studio-preview/frame";
import { cn } from "@/lib/utils";

import { CopyAction } from "../studio/chat/messages";
import { DeviceToggle, type DeviceWidth } from "../studio/preview-pane";
import { CpuMeter } from "./code-run-view";
import { formatCpu } from "./code-state";

const SOURCE_LABEL = {
  model: "Written by a model",
  default: "Stub written by code",
  template: "From the template",
  user: "Edited by you",
} as const;

const SOURCE_DOT = {
  model: "bg-accent",
  default: "bg-warning",
  template: "bg-border-strong",
  user: "bg-success",
} as const;

export const CODE_PANEL_COPY = {
  noFiles: "No files yet.",
  previewEmpty: "Nothing to preview yet",
  building: "Building the first version",
  buildingBody:
    "The preview appears here once the build passes in the sandbox. Follow each step in the chat.",
  notBuilt: "This version has no build to show. Open Checks to see what the sandbox reported.",
  olderVersion: (head: number) =>
    `The preview shows v${String(head)}, the current version. Builds of older versions are not kept.`,
  noChecks: "No sandbox checks yet",
  noChecksBody: "Checks appear after the first build runs in the sandbox.",
} as const;

const RUN_HINT: Readonly<
  Record<Exclude<CodeOutputKind, "static">, { title: string; steps: string }>
> = {
  server: {
    title: "This app runs on a server",
    steps: "npm install, npm run build, then npm start and open http://localhost:3000",
  },
  package: {
    title: "A command-line tool has no page to preview",
    steps: "npm install, npm run build, then node dist/cli.js --help",
  },
  extension: {
    title: "A browser extension runs inside Chrome",
    steps:
      "npm install and npm run build, then load the dist folder as an unpacked extension in chrome://extensions",
  },
};

function Empty({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 animate-fade-in flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <h2 className="font-serif text-2xl leading-tight text-text">{title}</h2>
      <div className="max-w-md text-sm text-text-muted text-pretty">{body}</div>
      {action}
    </div>
  );
}

export function CodePreviewStage({
  workspace,
  latest,
  selectedNumber,
  width,
  reloadKey,
  building,
  onDownload,
}: {
  workspace: CodeWorkspace;
  latest: CodeThreadEntry | null;
  selectedNumber: number | null;
  width: DeviceWidth;
  reloadKey: number;
  building: boolean;
  onDownload: () => void;
}) {
  const output = workspace.template?.output ?? "static";
  const head = workspace.head?.version ?? null;
  const download = (
    <button type="button" className="btn btn-secondary btn-sm" onClick={onDownload}>
      <Download aria-hidden="true" />
      Download the project
    </button>
  );
  if (output !== "static") {
    const hint = RUN_HINT[output];
    const server = latest?.serverPreview ?? null;
    return (
      <Empty
        title={hint.title}
        body={
          <>
            <p>
              Delegate installed, type-checked, built and tested it in a sandbox. To run it
              yourself: <span className="font-mono text-xs">{hint.steps}</span>.
            </p>
            {server === null ? null : (
              <p className="mt-3">
                <a href={server.url} target="_blank" rel="noopener noreferrer" className="link">
                  Open the running app
                  <ExternalLink className="ml-1 inline size-3.5" aria-hidden="true" />
                </a>{" "}
                {STUDIO_CODE_COPY.serverPreviewPublic}
              </p>
            )}
          </>
        }
        action={head === null || head.status === "scaffold" ? undefined : download}
      />
    );
  }
  if (workspace.preview === null)
    return building && (head === null || head.status === "scaffold") ? (
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-8" aria-busy="true">
        <span className="sr-only">{CODE_PANEL_COPY.building}</span>
        <span className="skeleton h-3 w-24" />
        <span className="skeleton h-9 w-2/3" />
        <span className="skeleton h-4 w-1/2" />
        <span className="skeleton mt-4 h-64 w-full rounded-lg" />
        <p className="text-sm text-text-muted">{CODE_PANEL_COPY.buildingBody}</p>
      </div>
    ) : (
      <Empty title={CODE_PANEL_COPY.previewEmpty} body={CODE_PANEL_COPY.notBuilt} />
    );
  const px = FRAME_WIDTHS[width].px;
  const older = head !== null && selectedNumber !== null && selectedNumber !== head.number;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {older ? (
        <p className="border-b border-border bg-surface-2 px-4 py-2 text-xs text-text-muted">
          {CODE_PANEL_COPY.olderVersion(head.number)}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-surface-2">
        <iframe
          key={`${workspace.preview.path}-${String(reloadKey)}`}
          src={workspace.preview.path}
          title={`Preview of version ${head === null ? "" : String(head.number)}`}
          sandbox={FRAME_SANDBOX}
          referrerPolicy={FRAME_REFERRER_POLICY}
          allow={FRAME_PERMISSIONS}
          style={px === null ? undefined : { width: px }}
          className={cn(
            "h-full min-h-112 border-0 bg-white transition-[width] duration-200 ease-out",
            px === null ? "w-full" : "max-w-full shadow-sm",
          )}
        />
      </div>
    </div>
  );
}

export function CodePreviewTools({
  width,
  onWidth,
  onReload,
  canPreview,
}: {
  width: DeviceWidth;
  onWidth: (width: DeviceWidth) => void;
  onReload: () => void;
  canPreview: boolean;
}) {
  if (!canPreview) return <span className="flex-1" />;
  return (
    <div className="flex flex-1 animate-fade-in items-center gap-1.5">
      <DeviceToggle width={width} onWidth={onWidth} />
      <button
        type="button"
        onClick={onReload}
        aria-label="Reload the preview"
        title="Reload the preview"
        className="btn btn-ghost btn-sm btn-icon"
      >
        <RefreshCw aria-hidden="true" />
      </button>
    </div>
  );
}

interface Folder {
  dir: string;
  files: SourcedCodeFile[];
}

function folders(files: readonly SourcedCodeFile[]): Folder[] {
  const byDir = new Map<string, SourcedCodeFile[]>();
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const cut = file.path.lastIndexOf("/");
    const dir = cut === -1 ? "" : file.path.slice(0, cut);
    byDir.set(dir, [...(byDir.get(dir) ?? []), file]);
  }
  return [...byDir.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, entries]) => ({ dir, files: entries }));
}

export function CodeFilesView({
  files,
  loading,
  error,
}: {
  files: readonly SourcedCodeFile[] | null;
  loading: boolean;
  error: string | null;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const grouped = useMemo(() => folders(files ?? []), [files]);
  const selected =
    files?.find((file) => file.path === chosen) ??
    files?.find((file) => /(?:^|\/)(?:App|page)\.tsx$/.test(file.path)) ??
    files?.[0] ??
    null;
  if (error !== null) return <Empty title="Files could not load" body={error} />;
  if (loading || files === null)
    return (
      <div className="flex min-h-0 flex-1 gap-4 p-4" aria-busy="true">
        <span className="skeleton h-full w-56 rounded-lg" />
        <span className="skeleton h-full flex-1 rounded-lg" />
      </div>
    );
  if (files.length === 0) return <Empty title={CODE_PANEL_COPY.noFiles} body="" />;
  const lines = selected?.content.split("\n") ?? [];
  if (lines.at(-1) === "") lines.pop();
  return (
    <div className="@container/files flex min-h-0 flex-1 flex-col @2xl/files:flex-row">
      <nav
        aria-label="Files"
        className="max-h-48 shrink-0 overflow-y-auto border-b border-border p-2 @2xl/files:max-h-none @2xl/files:w-64 @2xl/files:border-r @2xl/files:border-b-0"
      >
        {grouped.map((folder) => (
          <div key={folder.dir} className="flex flex-col pb-2">
            {folder.dir === "" ? null : (
              <p className="truncate px-2 py-1 font-mono text-2xs text-text-subtle">
                {folder.dir}/
              </p>
            )}
            <ul className="flex flex-col">
              {folder.files.map((file) => {
                const active = file.path === selected?.path;
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => {
                        setChosen(file.path);
                      }}
                      title={`${file.path} · ${SOURCE_LABEL[file.source]}`}
                      className={cn(
                        "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
                        active ? "bg-surface-3 text-text" : "text-text-muted hover:bg-surface-2",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn("size-1.5 shrink-0 rounded-full", SOURCE_DOT[file.source])}
                      />
                      <span className="min-w-0 truncate font-mono">
                        {file.path.slice(folder.dir === "" ? 0 : folder.dir.length + 1)}
                      </span>
                      <span className="sr-only">: {SOURCE_LABEL[file.source]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {selected === null ? null : (
        <section aria-label={selected.path} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-1.5">
            <span className="min-w-0 truncate font-mono text-xs text-text">{selected.path}</span>
            <span
              className={cn(
                "shrink-0 text-2xs",
                selected.source === "default" ? "text-warning" : "text-text-subtle",
              )}
            >
              {SOURCE_LABEL[selected.source]}
            </span>
            <span className="ml-auto shrink-0 text-2xs text-text-subtle tabular">
              {selected.bytes.toLocaleString("en-GB")} bytes
            </span>
            <CopyAction text={selected.content} label="Copy the file" />
          </header>
          <div className="min-h-0 flex-1 overflow-auto bg-surface-2/40">
            <table className="w-full border-collapse font-mono text-xs leading-5">
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index} className="align-top">
                    <td className="w-10 pr-3 pl-3 text-right text-text-subtle tabular select-none">
                      {index + 1}
                    </td>
                    <td className="pr-4 whitespace-pre text-text">{line === "" ? " " : line}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

const STATUS_TONE = {
  passed: "badge-success",
  failed: "badge-danger",
  refused: "badge-warning",
  unavailable: "badge-warning",
} as const;

export function CodeChecksView({
  entry,
  usage,
}: {
  entry: CodeThreadEntry | null;
  usage: SandboxUsage | null;
}) {
  const checks = entry?.checks ?? null;
  if (entry === null || checks === null)
    return (
      <div className="flex flex-col gap-6">
        <Empty title={CODE_PANEL_COPY.noChecks} body={CODE_PANEL_COPY.noChecksBody} />
        {usage === null ? null : <CpuMeter usage={usage} />}
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section className="card flex min-w-0 flex-col gap-3 p-4" aria-label="Last sandbox job">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="title-card">
            {entry.version === null
              ? "Last sandbox job"
              : `Version ${String(entry.version.number)}`}
          </h3>
          <span className={cn("badge", STATUS_TONE[checks.status])}>{checks.status}</span>
          <span className="ml-auto text-xs text-text-muted tabular">
            {entry.jobs} {entry.jobs === 1 ? "job" : "jobs"} · {formatCpu(entry.cpuMsCharged)} of
            sandbox CPU
          </span>
        </div>
        <ul className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-sm @md:grid-cols-3">
          {checks.steps.map((step) => (
            <li key={step.step} className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  step.exitCode === 0 && !step.timedOut ? "bg-success" : "bg-danger",
                )}
              />
              <span className="min-w-0 truncate text-text">{step.step}</span>
              <span className="shrink-0 text-xs text-text-subtle tabular">
                {step.timedOut ? "timed out" : `${(step.durationMs / 1000).toFixed(1)} s`}
              </span>
              <span className="sr-only">
                {step.exitCode === 0 && !step.timedOut ? "passed" : "failed"}
              </span>
            </li>
          ))}
        </ul>
        {entry.version?.status === "partial" && entry.version.files.default > 0 ? (
          <p className="text-sm text-warning text-pretty">{STUDIO_CODE_COPY.stubbed}</p>
        ) : null}
      </section>
      {checks.diagnostics.length === 0 ? null : (
        <section className="flex min-w-0 flex-col gap-2" aria-label="Errors still open">
          <h3 className="title-card">
            {entry.finished ? "Errors still open" : "What the checks reported"}
          </h3>
          <ul className="code-block flex max-h-80 flex-col gap-1.5 overflow-auto">
            {checks.diagnostics.map((diagnostic, index) => (
              <li key={`${diagnostic.path ?? "project"}-${String(index)}`} className="break-words">
                <span className="font-mono break-all text-text">
                  {diagnostic.path ?? "project"}
                  {diagnostic.line === null ? "" : `:${String(diagnostic.line)}`}
                </span>{" "}
                <span className="font-sans text-text-muted">{diagnostic.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {checks.steps
        .filter((step) => step.outputTail !== "")
        .map((step) => (
          <details key={step.step} className="group/details min-w-0 text-sm">
            <summary className="cursor-pointer text-text-muted select-none hover:text-text">
              Output of {step.step}
            </summary>
            <pre className="code-block mt-2 max-h-80 overflow-auto text-xs whitespace-pre-wrap">
              {step.outputTail}
            </pre>
          </details>
        ))}
      {usage === null ? null : <CpuMeter usage={usage} />}
    </div>
  );
}
