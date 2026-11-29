"use client";

import { STUDIO_COPY } from "@delegate/studio";
import { FileSpreadsheet, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { readCsvFile, type CsvPreview } from "@/lib/studio/csv";
import { formatBytes } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { badgeClass } from "./notice";

export type CsvPickState =
  | { kind: "idle" }
  | { kind: "reading"; name: string }
  | { kind: "invalid"; name: string; message: string }
  | { kind: "ready"; preview: CsvPreview };

export function useCsvPick() {
  const [state, setState] = useState<CsvPickState>({ kind: "idle" });
  const pick = async (file: File) => {
    setState({ kind: "reading", name: file.name });
    const result = await readCsvFile(file);
    setState(
      result.ok
        ? { kind: "ready", preview: result.preview }
        : { kind: "invalid", name: file.name, message: result.message },
    );
  };
  return {
    state,
    pick,
    clear: () => {
      setState({ kind: "idle" });
    },
  };
}

export function CsvButton({
  onPick,
  disabled,
  label = "Use a CSV",
  collapse = false,
}: {
  onPick: (file: File) => void;
  disabled?: boolean;
  label?: string;
  collapse?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onPick(file);
        }}
      />
      <button
        type="button"
        className={cn(
          "btn btn-ghost btn-sm",
          collapse ? "w-8 px-0 @md:w-auto @md:px-2.5" : "px-2.5",
        )}
        disabled={disabled}
        aria-label={collapse ? label : undefined}
        title={collapse ? label : undefined}
        onClick={() => inputRef.current?.click()}
      >
        <FileSpreadsheet className="size-4" aria-hidden="true" />
        <span className={collapse ? "hidden @md:inline" : undefined}>{label}</span>
      </button>
    </>
  );
}

const TYPE_TONE = {
  number: "accent",
  date: "neutral",
  boolean: "neutral",
  text: "neutral",
} as const;

export function CsvPreviewCard({
  state,
  onClear,
  serverMessage,
}: {
  state: CsvPickState;
  onClear: () => void;
  serverMessage?: string | null;
}) {
  if (state.kind === "idle") return null;
  if (state.kind === "reading")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-text-muted">
        <span
          className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"
          aria-hidden="true"
        />
        <span className="min-w-0 break-words">Reading {state.name} in your browser…</span>
      </p>
    );
  if (state.kind === "invalid")
    return (
      <div
        role="alert"
        className="flex animate-fade-in flex-col gap-1 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm"
      >
        <p className="font-medium break-words text-danger">
          {state.name} cannot be used: {state.message}
        </p>
        <p className="text-text-muted text-pretty">{STUDIO_COPY.datasetRules}</p>
        <button type="button" onClick={onClear} className="link mt-1 self-start text-sm">
          Choose another file
        </button>
      </div>
    );
  const { preview } = state;
  return (
    <figure className="card flex min-w-0 animate-fade-in flex-col gap-3 overflow-hidden p-3">
      <figcaption className="flex items-center gap-3 text-sm">
        <FileSpreadsheet className="size-4 shrink-0 text-text-subtle" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="min-w-0 truncate font-medium">{preview.upload.name}</span>
          <span className="text-xs text-text-subtle tabular">
            {preview.rows.toLocaleString("en-GB")} rows · {preview.columns.length} columns ·{" "}
            {formatBytes(preview.bytes)}
          </span>
        </span>
        <button
          type="button"
          onClick={onClear}
          className="btn btn-ghost btn-xs btn-icon"
          aria-label={`Remove ${preview.upload.name}`}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </figcaption>
      <div className="-mx-3 overflow-x-auto border-y border-border bg-surface">
        <table className="table-ui text-xs">
          <caption className="sr-only">
            First rows of {preview.upload.name}, as typed by the preview
          </caption>
          <thead>
            <tr>
              {preview.columns.map((column, index) => (
                <th
                  key={`${column.label}-${String(index)}`}
                  scope="col"
                  className="py-2 align-bottom"
                >
                  <span className="flex flex-col gap-1">
                    <span className="truncate text-text">{column.label}</span>
                    <span className={cn(badgeClass(TYPE_TONE[column.type]), "self-start")}>
                      {column.type}
                    </span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.sample.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={cn(
                      "max-w-48 truncate py-1.5 text-xs",
                      preview.columns[cellIndex]?.type === "number" ? "text-right tabular" : "",
                    )}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-text-subtle text-pretty">
        Typed in your browser for this preview. The server parses the file again and decides; no
        formula is ever run and a model never sees a label or a cell.
      </p>
      {serverMessage === null || serverMessage === undefined ? null : (
        <p role="alert" className="text-xs text-danger">
          {serverMessage}
        </p>
      )}
    </figure>
  );
}
