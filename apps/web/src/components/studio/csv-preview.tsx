"use client";

import { STUDIO_COPY } from "@delegate/studio";
import { FileSpreadsheet, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { readCsvFile, type CsvPreview } from "@/lib/studio/csv";
import { formatBytes } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { actionButton, Chip } from "../run/primitives";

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
}: {
  onPick: (file: File) => void;
  disabled?: boolean;
  label?: string;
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
        className={actionButton}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        <FileSpreadsheet className="size-3.5" aria-hidden="true" />
        {label}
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
      <p role="status" className="text-sm text-text-muted">
        Reading {state.name} in your browser…
      </p>
    );
  if (state.kind === "invalid")
    return (
      <div
        role="alert"
        className="flex flex-col gap-1 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm"
      >
        <p className="font-medium text-text">
          {state.name} cannot be used: {state.message}
        </p>
        <p className="text-text-muted">{STUDIO_COPY.datasetRules}</p>
        <button
          type="button"
          onClick={onClear}
          className="self-start text-xs text-text underline underline-offset-4"
        >
          Choose another file
        </button>
      </div>
    );
  const { preview } = state;
  return (
    <figure className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3 py-2.5">
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <FileSpreadsheet className="size-4 text-text-subtle" aria-hidden="true" />
        <span className="font-medium">{preview.upload.name}</span>
        <span className="font-mono text-2xs text-text-subtle tabular">
          {preview.rows.toLocaleString("en-GB")} rows · {preview.columns.length} columns ·{" "}
          {formatBytes(preview.bytes)}
        </span>
        <button
          type="button"
          onClick={onClear}
          className="ml-auto inline-flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-2 hover:text-text"
          aria-label={`Remove ${preview.upload.name}`}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </figcaption>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">
            First rows of {preview.upload.name}, as typed by the preview
          </caption>
          <thead>
            <tr>
              {preview.columns.map((column, index) => (
                <th
                  key={`${column.label}-${String(index)}`}
                  scope="col"
                  className="border-b border-border px-2 py-1.5 align-bottom font-medium whitespace-nowrap"
                >
                  <span className="flex flex-col gap-1">
                    <span className="truncate">{column.label}</span>
                    <Chip tone={TYPE_TONE[column.type]} className="self-start">
                      {column.type}
                    </Chip>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.sample.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border last:border-0">
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={cn(
                      "max-w-[12rem] truncate px-2 py-1 font-mono text-2xs",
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
      <p className="text-xs text-text-subtle">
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
