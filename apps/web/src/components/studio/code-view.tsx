"use client";

import type { VersionFiles, VersionView } from "@delegate/studio";
import { Check, Copy, Download, FileCode, Folder, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import type { StudioClient } from "@/lib/studio/api-client";
import {
  diffStats,
  fileTree,
  formatMarkup,
  languageOf,
  lineDiff,
  searchFiles,
  type DiffLine,
} from "@/lib/studio/code-view";
import { diffManifests, type FileChange } from "@/lib/studio/compare";
import { highlight, type CodeToken } from "@/lib/studio/highlight";
import { formatBytes } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { downloadZip } from "../studio-ship/client";
import { TOKEN_CLASSES } from "./chat/markdown";
import { useCopy } from "./chat/messages";
import { badgeClass } from "./notice";

type Loaded =
  { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; files: VersionFiles };

const CHANGE_TONE: Record<FileChange["kind"], "neutral" | "success" | "warning" | "danger"> = {
  same: "neutral",
  added: "success",
  changed: "warning",
  removed: "danger",
};

function useVersionFiles(
  client: StudioClient,
  projectId: string,
  versionId: string | null,
): Loaded | null {
  const [loaded, setLoaded] = useState<{ versionId: string; value: Loaded } | null>(null);
  useEffect(() => {
    if (versionId === null) return;
    let cancelled = false;
    void client.versionFiles(projectId, versionId).then((result) => {
      if (cancelled) return;
      setLoaded({
        versionId,
        value: result.ok
          ? { kind: "ready", files: result.data }
          : { kind: "error", message: result.error.message },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [client, projectId, versionId]);
  if (versionId === null) return null;
  return loaded?.versionId === versionId ? loaded.value : { kind: "loading" };
}

function tokenLines(tokens: readonly CodeToken[]): CodeToken[][] {
  const lines: CodeToken[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part !== "") lines.at(-1)?.push({ kind: token.kind, text: part });
    });
  }
  return lines;
}

function Tokens({ tokens }: { tokens: readonly CodeToken[] }) {
  return (
    <>
      {tokens.map((token, index) => {
        const tokenClass = TOKEN_CLASSES[token.kind];
        return tokenClass === null ? (
          token.text
        ) : (
          <span key={index} className={tokenClass}>
            {token.text}
          </span>
        );
      })}
    </>
  );
}

const CHUNK = 200;

function CodeLines({
  code,
  lang,
  focusLine,
}: {
  code: string;
  lang: string | null;
  focusLine: number | null;
}) {
  const lines = useMemo(() => tokenLines(highlight(code, lang)), [code, lang]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusLine === null) return;
    ref.current
      ?.querySelector(`[data-line="${String(focusLine)}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [focusLine, code]);
  const chunks: CodeToken[][][] = [];
  for (let index = 0; index < lines.length; index += CHUNK)
    chunks.push(lines.slice(index, index + CHUNK));
  const gutter = String(lines.length).length;
  return (
    <div ref={ref} className="min-w-0 font-mono text-xs leading-5">
      {chunks.map((chunk, chunkIndex) => (
        <div
          key={chunkIndex}
          className="[contain-intrinsic-size:auto_4000px] [content-visibility:auto]"
        >
          {chunk.map((tokens, offset) => {
            const number = chunkIndex * CHUNK + offset + 1;
            return (
              <div
                key={number}
                data-line={number}
                className={cn(
                  "flex min-w-max",
                  number === focusLine ? "bg-accent-soft" : "hover:bg-surface-2/60",
                )}
              >
                <span
                  aria-hidden="true"
                  className="sticky left-0 shrink-0 bg-inherit pr-3 pl-3 text-right text-text-subtle select-none tabular"
                  style={{ width: `${String(gutter + 3)}ch` }}
                >
                  {number}
                </span>
                <span className="pr-4 whitespace-pre">
                  <Tokens tokens={tokens} />
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function DiffLines({ lines }: { lines: readonly DiffLine[] }) {
  return (
    <div className="min-w-0 font-mono text-xs leading-5">
      {lines.map((line, index) => (
        <div
          key={index}
          className={cn(
            "flex min-w-max",
            line.kind === "added" && "bg-success-soft",
            line.kind === "removed" && "bg-danger-soft",
          )}
        >
          <span
            aria-hidden="true"
            className="w-10 shrink-0 pr-2 text-right text-text-subtle select-none tabular"
          >
            {line.kind === "added" ? "" : line.left}
          </span>
          <span
            aria-hidden="true"
            className="w-10 shrink-0 pr-2 text-right text-text-subtle select-none tabular"
          >
            {line.kind === "removed" ? "" : line.right}
          </span>
          <span
            className={cn(
              "w-4 shrink-0 select-none",
              line.kind === "added" ? "text-success" : line.kind === "removed" ? "text-danger" : "",
            )}
          >
            <span className="sr-only">
              {line.kind === "added" ? "added" : line.kind === "removed" ? "removed" : ""}
            </span>
            <span aria-hidden="true">
              {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
            </span>
          </span>
          <span className="pr-4 whitespace-pre">{line.text}</span>
        </div>
      ))}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => {
        copy(text);
      }}
      className="btn btn-ghost btn-xs"
    >
      {copied ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      <span className="sr-only">{label}</span>
    </button>
  );
}

function saveFile(path: string, content: string, mediaType: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = path.split("/").at(-1) ?? "file.txt";
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5_000);
}

function Highlighted({ text, start, end }: { text: string; start: number; end: number }) {
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-accent-soft text-accent">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return <div className="card-muted px-3 py-2.5 text-sm text-text-muted">{children}</div>;
}

export function CodeView({
  client,
  projectId,
  version,
  parent,
}: {
  client: StudioClient;
  projectId: string;
  version: VersionView | null;
  parent: VersionView | null | "none";
}) {
  const searchId = useId();
  const versionId = version?.version.id ?? null;
  const parentId = parent === "none" || parent === null ? null : parent.version.id;
  const files = useVersionFiles(client, projectId, versionId);
  const parentFiles = useVersionFiles(client, projectId, parentId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [formatted, setFormatted] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [zip, setZip] = useState<{ busy: boolean; message: string | null }>({
    busy: false,
    message: null,
  });

  if (version === null) return <Frame>Loading this version…</Frame>;
  if (files === null || files.kind === "loading")
    return (
      <div aria-busy="true" aria-label="Loading the files" className="flex flex-col gap-3">
        <span className="skeleton h-9 w-full rounded-lg" />
        <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-[14rem_minmax(0,1fr)]">
          <span className="skeleton h-48 rounded-lg" />
          <span className="skeleton h-96 rounded-lg" />
        </div>
      </div>
    );
  if (files.kind === "error")
    return (
      <div
        role="alert"
        className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger"
      >
        {files.message}
      </div>
    );

  const list = files.files.files;
  const changes = diffManifests(
    parent === "none" || parent === null ? null : parent.manifest,
    version.manifest,
  );
  const changeOf = new Map(changes.map((change) => [change.path, change.kind]));
  const current =
    list.find((file) => file.path === chosen) ??
    list.find((file) => file.path === "index.html") ??
    list[0];
  const isMarkup = current?.mediaType.startsWith("text/html") === true;
  const shown =
    current === undefined
      ? ""
      : isMarkup && formatted
        ? formatMarkup(current.content)
        : current.content;
  const before =
    current === undefined || parentFiles?.kind !== "ready"
      ? null
      : (parentFiles.files.files.find((file) => file.path === current.path) ?? null);
  const changed = current !== undefined && changeOf.get(current.path) === "changed";
  const diff =
    showDiff && changed && before !== null
      ? lineDiff(isMarkup && formatted ? formatMarkup(before.content) : before.content, shown)
      : null;
  const search = searchFiles(
    list.map((file) => ({
      path: file.path,
      content:
        file.mediaType.startsWith("text/html") && formatted
          ? formatMarkup(file.content)
          : file.content,
    })),
    query,
  );
  const rows = fileTree(list.map((file) => file.path));
  const removed = changes.filter((change) => change.kind === "removed");
  const parentNumber = parent === "none" || parent === null ? null : parent.version.number;

  const open = (path: string, line: number | null) => {
    setChosen(path);
    setFocusLine(line);
    setShowDiff(false);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <label htmlFor={searchId} className="sr-only">
            Search in every file
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-subtle"
          />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="Search in every file"
            className="field h-9 pl-8"
          />
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={zip.busy}
          onClick={() => {
            setZip({ busy: true, message: null });
            void downloadZip(projectId, version.version.id).then((result) => {
              setZip({ busy: false, message: result.ok ? null : result.message });
            });
          }}
        >
          <Download aria-hidden="true" />
          {zip.busy ? "Preparing…" : "Download .zip"}
        </button>
      </div>
      {zip.message === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {zip.message}
        </p>
      )}
      <p className="text-xs text-text-subtle tabular">
        {list.length} files · {formatBytes(version.manifest.totalBytes)} · kit{" "}
        {version.manifest.kitVersion}
        {parentNumber === null
          ? parent === "none"
            ? " · first version"
            : " · loading the version it came from"
          : ` · compared with v${String(parentNumber)}`}
      </p>
      <div className="grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Files" className="card min-w-0 self-start overflow-hidden p-1">
          {query.trim() === "" ? (
            <ul className="flex flex-col">
              {rows.map((row) =>
                row.kind === "folder" ? (
                  <li
                    key={`folder:${row.path}`}
                    className="flex h-7 items-center gap-1.5 px-2 text-xs text-text-subtle"
                    style={{ paddingLeft: `${String(0.5 + row.depth * 0.75)}rem` }}
                  >
                    <Folder aria-hidden="true" className="size-3.5" />
                    {row.name}
                  </li>
                ) : (
                  <li key={row.path}>
                    <button
                      type="button"
                      aria-current={row.path === current?.path ? "true" : undefined}
                      onClick={() => {
                        open(row.path, null);
                      }}
                      style={{ paddingLeft: `${String(0.5 + row.depth * 0.75)}rem` }}
                      className={cn(
                        "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-left text-xs transition-colors duration-150",
                        row.path === current?.path
                          ? "bg-accent-soft text-accent"
                          : "text-text hover:bg-surface-2",
                      )}
                    >
                      <FileCode aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono">{row.name}</span>
                      {changeOf.get(row.path) === undefined ||
                      changeOf.get(row.path) === "same" ? null : (
                        <span className={badgeClass(CHANGE_TONE[changeOf.get(row.path) ?? "same"])}>
                          {changeOf.get(row.path)}
                        </span>
                      )}
                    </button>
                  </li>
                ),
              )}
              {removed.map((change) => (
                <li
                  key={`removed:${change.path}`}
                  className="flex h-7 items-center gap-1.5 px-2 font-mono text-xs text-text-subtle line-through"
                >
                  {change.path}
                </li>
              ))}
            </ul>
          ) : search.hits.length === 0 ? (
            <p className="px-2 py-2 text-xs text-text-muted">
              Nothing matches {`“${query.trim()}”`}.
            </p>
          ) : (
            <ul aria-label="Search results" className="flex max-h-[28rem] flex-col overflow-y-auto">
              {search.hits.map((hit, index) => (
                <li key={`${hit.path}:${String(hit.line)}:${String(index)}`}>
                  <button
                    type="button"
                    onClick={() => {
                      open(hit.path, hit.line);
                    }}
                    className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-surface-2"
                  >
                    <span className="truncate font-mono text-2xs text-text-subtle">
                      {hit.path}:{hit.line}
                    </span>
                    <span className="truncate font-mono text-xs text-text">
                      <Highlighted text={hit.text} start={hit.start} end={hit.end} />
                    </span>
                  </button>
                </li>
              ))}
              {search.truncated ? (
                <li className="px-2 py-1.5 text-2xs text-text-subtle">
                  Showing the first {search.hits.length} matches.
                </li>
              ) : null}
            </ul>
          )}
        </nav>
        {current === undefined ? (
          <Frame>This version serves no files.</Frame>
        ) : (
          <figure className="min-w-0 overflow-hidden rounded-lg border border-border bg-surface">
            <figcaption className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border py-1 pr-1 pl-3 text-xs text-text-muted">
              <span className="min-w-0 flex-1 truncate font-mono text-text">{current.path}</span>
              <span className="tabular">{formatBytes(current.bytes)}</span>
              {isMarkup ? (
                <div role="group" aria-label="Layout" className="segmented">
                  {(
                    [
                      ["formatted", "Formatted"],
                      ["exact", "Exact bytes"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={(id === "formatted") === formatted}
                      data-state={(id === "formatted") === formatted ? "active" : undefined}
                      onClick={() => {
                        setFormatted(id === "formatted");
                      }}
                      className="tab h-6 px-2 text-xs"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
              {changed && before !== null ? (
                <button
                  type="button"
                  aria-pressed={showDiff}
                  onClick={() => {
                    setShowDiff((value) => !value);
                  }}
                  className={cn(
                    "btn btn-xs",
                    showDiff ? "bg-accent-soft text-accent" : "btn-ghost",
                  )}
                >
                  {showDiff ? "Show the file" : `Changes from v${String(parentNumber ?? "")}`}
                </button>
              ) : null}
              <CopyButton text={current.content} label={current.path} />
              <button
                type="button"
                onClick={() => {
                  saveFile(current.path, current.content, current.mediaType);
                }}
                aria-label={`Download ${current.path}`}
                title={`Download ${current.path}`}
                className="btn btn-ghost btn-xs btn-icon"
              >
                <Download aria-hidden="true" />
              </button>
            </figcaption>
            {showDiff && diff === null ? (
              <p className="flex items-center gap-2 px-3 py-3 text-xs text-text-muted">
                <X aria-hidden="true" className="size-3.5" />
                This file is too large to compare here. Download both versions to compare them.
              </p>
            ) : null}
            {showDiff && diff !== null ? (
              <>
                <p className="border-b border-border px-3 py-1.5 text-xs text-text-subtle tabular">
                  {diffStats(diff).added} added, {diffStats(diff).removed} removed
                </p>
                <div className="max-h-[36rem] overflow-auto py-2">
                  <DiffLines lines={diff} />
                </div>
              </>
            ) : null}
            {showDiff ? null : (
              <div className="max-h-[36rem] overflow-auto py-2" tabIndex={0}>
                <CodeLines code={shown} lang={languageOf(current.path)} focusLine={focusLine} />
              </div>
            )}
          </figure>
        )}
      </div>
    </div>
  );
}
