"use client";

import { AlertCircle, ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { CONSOLE_KIND_LABELS, type ConsoleEntry } from "@/lib/studio/preview-console";
import { cn } from "@/lib/utils";

export function PreviewConsole({
  entries,
  probed,
  onFix,
  onShowBlock,
  onClear,
  fixDisabled,
}: {
  entries: readonly ConsoleEntry[];
  probed: boolean;
  onFix: (entries: readonly ConsoleEntry[]) => void;
  onShowBlock: (target: { pageId: string; blockId: string }) => void;
  onClear: () => void;
  fixDisabled: string | null;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  if (entries.length > 0 && seen === 0) {
    setSeen(entries.length);
    setOpen(true);
  } else if (entries.length === 0 && seen !== 0) setSeen(0);
  const count = entries.reduce((sum, entry) => sum + entry.count, 0);
  return (
    <section aria-label="Console" className="shrink-0 border-t border-border bg-bg">
      <div className="flex h-9 items-center gap-2 pr-2 pl-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => {
            setOpen((value) => !value);
          }}
          className="btn btn-ghost btn-xs gap-1.5 text-text-muted hover:text-text"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("size-3.5 transition-transform duration-150", open ? "" : "-rotate-90")}
          />
          Console
          {count === 0 ? null : (
            <span className="badge badge-danger tabular">
              {count} {count === 1 ? "problem" : "problems"}
            </span>
          )}
        </button>
        <span className="min-w-0 flex-1 truncate text-xs text-text-subtle">
          {count === 0 ? (probed ? "No errors from this page." : "Listening to this page") : null}
        </span>
        {count === 0 ? null : (
          <>
            {entries.length > 1 ? (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={fixDisabled !== null}
                title={fixDisabled ?? "Ask Delegate to fix every problem listed here"}
                onClick={() => {
                  onFix(entries);
                }}
              >
                Fix all
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost btn-xs" onClick={onClear}>
              Clear
            </button>
          </>
        )}
      </div>
      {open ? (
        <div
          id={bodyId}
          className="max-h-52 animate-fade-in overflow-y-auto border-t border-border"
        >
          {entries.length === 0 ? (
            <p className="px-3 py-3 text-xs text-text-muted text-pretty">
              Script errors, failed loads, blocked requests and failed browser checks from the page
              in the preview show here as they happen.
            </p>
          ) : (
            <ol className="flex flex-col divide-y divide-border">
              {entries.map((entry) => (
                <li key={entry.id} className="flex min-w-0 items-start gap-2.5 px-3 py-2">
                  <AlertCircle
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-danger"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p className="text-xs font-medium text-text">
                      {CONSOLE_KIND_LABELS[entry.kind]}
                      {entry.count > 1 ? (
                        <span className="ml-1.5 font-normal text-text-subtle tabular">
                          × {entry.count}
                        </span>
                      ) : null}
                    </p>
                    <p className="font-mono text-xs break-words text-text-muted">{entry.message}</p>
                    {entry.line === null &&
                    entry.source === null &&
                    entry.blockId === null ? null : (
                      <p className="font-mono text-2xs break-all text-text-subtle">
                        {[
                          entry.line === null ? null : `line ${String(entry.line)}`,
                          entry.source,
                          entry.blockId === null ? null : `block ${entry.blockId}`,
                        ]
                          .filter((part): part is string => part !== null)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {entry.pageId === null || entry.blockId === null ? null : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => {
                          if (entry.pageId !== null && entry.blockId !== null)
                            onShowBlock({ pageId: entry.pageId, blockId: entry.blockId });
                        }}
                      >
                        Show block
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      disabled={fixDisabled !== null}
                      title={fixDisabled ?? "Write a build request that fixes this"}
                      onClick={() => {
                        onFix([entry]);
                      }}
                    >
                      Fix this
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </section>
  );
}
