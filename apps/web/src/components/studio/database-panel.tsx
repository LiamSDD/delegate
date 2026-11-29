"use client";

import {
  DATA_COLUMN_TYPES,
  DATA_FILTER_OPS,
  DataColumnSchema,
  DataTableNameSchema,
  DataValueSchema,
  type DataColumn,
  type DataColumnInput,
  type DataColumnType,
  type DataFilterOp,
  type DataKeyView,
  type DataRow,
  type DataTableView,
  type DataUsage,
  type DataValue,
} from "@delegate/studio";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import {
  createDataClient,
  exportPath,
  type DataClient,
  type DataClientError,
  type DataOverview,
  type KeyCreated,
  type RowFilter,
  type RowPage,
} from "@/lib/studio/data-client";
import { formatBytes, relativeTime } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { StudioNotice } from "./notice";

export const DATABASE_COPY = {
  loading: "Loading tables…",
  unavailable: "The project database is not available on this deployment.",
  noTables: "No tables yet. Create one, then add columns or import a CSV.",
  tableName: "Lowercase letters, digits and underscores, starting with a letter.",
  publicRead:
    "Anyone can read its rows from the Data API without a key. Adding, changing and deleting rows still needs a key.",
  ownedRowsLabel: "Rows belong to the signed-in app user",
  ownedRows:
    "With it on, app users reach only their own rows through the Data API; the project key still sees every row.",
  noColumns:
    "No columns yet. Add one, or import a CSV and its header becomes the columns of this empty table.",
  importIntro: "CSV columns are matched to this table's columns by name; others are skipped.",
  dataApi:
    "Your app reads and writes these tables over HTTPS, sending a project key as a Bearer token.",
  keyOnce: "Delegate keeps only a hash of this key, so this is the only time it is shown.",
  saveForBuilds: "Also save as DELEGATE_DATA_KEY for builds and deploys",
  encryptionOff:
    "Saving for builds needs DELEGATE_ENCRYPTION_KEY, which is not set on this deployment. The key is still shown here once.",
} as const;

export const TYPE_LABELS: Readonly<Record<DataColumnType, string>> = {
  text: "Text",
  number: "Number",
  integer: "Whole number",
  boolean: "True or false",
  datetime: "Date and time",
  json: "JSON",
  reference: "Reference",
};

export const FILTER_LABELS: Readonly<Record<DataFilterOp, string>> = {
  eq: "equals",
  neq: "is not",
  gt: "greater than",
  gte: "at least",
  lt: "less than",
  lte: "at most",
  like: "contains",
  is: "is",
};

const PAGE_SIZE = 50;
const DEFAULT_SORT = { column: "created_at", desc: true } as const;
const BUILTIN_NAMES = ["id", "created_at", "updated_at"] as const;
const BUILTIN_COLUMNS: readonly DataColumn[] = [
  { name: "id", type: "reference", required: true, unique: true, references: "self" },
  { name: "created_at", type: "datetime", required: true, unique: false },
  { name: "updated_at", type: "datetime", required: true, unique: false },
];

export const dangerButton = "btn btn-danger btn-sm";

const cellField = "field h-7 min-w-32 rounded-sm px-2 text-xs";

const sectionTitle = "text-sm font-medium text-text";

const subsectionTitle = "text-xs font-medium text-text-muted";

const listCard = "card flex min-w-0 flex-col divide-y divide-border overflow-hidden";

const checkbox = "mt-0.5 size-4 shrink-0 accent-accent";

const emptyState =
  "rounded-lg border border-dashed border-border p-4 text-sm text-text-muted text-pretty";

const codeBlock =
  "block min-w-0 rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs break-all text-text select-all";

export function localError(message: string, issues: readonly string[] = []): DataClientError {
  return { status: 0, code: "invalid", message, issues: [...issues] };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function toLocalInput(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function fromLocalInput(local: string): string | null {
  if (local.trim() === "") return null;
  const at = new Date(local);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export function cellDraft(column: Pick<DataColumn, "type">, value: DataValue | undefined): string {
  if (value === undefined || value === null) return "";
  switch (column.type) {
    case "boolean":
      return value === true ? "true" : "false";
    case "datetime":
      return typeof value === "string" ? toLocalInput(value) : "";
    case "json":
      return JSON.stringify(value, null, 2);
    case "text":
    case "number":
    case "integer":
    case "reference":
      return typeof value === "string" ? value : JSON.stringify(value);
  }
}

export type CellParse = { ok: true; value: DataValue } | { ok: false; message: string };

export function parseCell(column: Pick<DataColumn, "name" | "type">, raw: string): CellParse {
  const text = raw.trim();
  const fail = (message: string): CellParse => ({
    ok: false,
    message: `${column.name}: ${message}`,
  });
  if (column.type === "text") return { ok: true, value: raw === "" ? null : raw };
  if (text === "") return { ok: true, value: null };
  switch (column.type) {
    case "number": {
      const value = Number(text);
      return Number.isFinite(value) ? { ok: true, value } : fail("expects a number");
    }
    case "integer": {
      const value = Number(text);
      return Number.isSafeInteger(value) ? { ok: true, value } : fail("expects a whole number");
    }
    case "boolean":
      return text === "true" || text === "false"
        ? { ok: true, value: text === "true" }
        : fail("expects true or false");
    case "datetime": {
      const iso = fromLocalInput(text);
      return iso === null ? fail("expects a date and time") : { ok: true, value: iso };
    }
    case "json": {
      try {
        const parsed = DataValueSchema.safeParse(JSON.parse(text) as unknown);
        return parsed.success ? { ok: true, value: parsed.data } : fail("is not valid JSON");
      } catch {
        return fail("is not valid JSON");
      }
    }
    case "reference":
      return { ok: true, value: text };
  }
}

export type Drafts = Record<string, string>;

export function rowDrafts(columns: readonly DataColumn[], row: DataRow | null): Drafts {
  return Object.fromEntries(
    columns.map((column) => [
      column.name,
      row !== null
        ? cellDraft(column, row[column.name])
        : column.default !== undefined
          ? cellDraft(column, column.default)
          : column.type === "boolean"
            ? "false"
            : "",
    ]),
  );
}

export type RowPayload =
  { ok: true; row: Record<string, DataValue> } | { ok: false; issues: string[] };

export function rowPayload(
  columns: readonly DataColumn[],
  draft: Drafts,
  original: Drafts | null,
): RowPayload {
  const row: Record<string, DataValue> = {};
  const issues: string[] = [];
  for (const column of columns) {
    const raw = draft[column.name] ?? "";
    if (original === null ? raw === "" : raw === (original[column.name] ?? "")) continue;
    const parsed = parseCell(column, raw);
    if (parsed.ok) row[column.name] = parsed.value;
    else issues.push(parsed.message);
  }
  return issues.length === 0 ? { ok: true, row } : { ok: false, issues };
}

export function displayCell(
  column: Pick<DataColumn, "type">,
  value: DataValue | undefined,
): string {
  if (value === undefined || value === null) return "";
  if (column.type === "datetime" && typeof value === "string") {
    const at = new Date(value);
    return Number.isNaN(at.getTime())
      ? value
      : at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  }
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

export interface ColumnDraft {
  name: string;
  type: DataColumnType;
  required: boolean;
  unique: boolean;
  defaultValue: string;
  references: string;
}

export function columnDraft(column?: DataColumn): ColumnDraft {
  if (column === undefined)
    return {
      name: "",
      type: "text",
      required: false,
      unique: false,
      defaultValue: "",
      references: "",
    };
  return {
    name: column.name,
    type: column.type,
    required: column.required,
    unique: column.unique,
    defaultValue: column.default === undefined ? "" : cellDraft(column, column.default),
    references: column.references ?? "",
  };
}

export type ColumnParse = { ok: true; column: DataColumnInput } | { ok: false; issues: string[] };

export function columnFromDraft(draft: ColumnDraft): ColumnParse {
  const candidate: Record<string, unknown> = {
    name: draft.name.trim(),
    type: draft.type,
    required: draft.required,
    unique: draft.type === "json" ? false : draft.unique,
  };
  if (draft.type === "reference") {
    if (draft.references !== "") candidate.references = draft.references;
  } else if (!draft.unique && draft.defaultValue !== "") {
    const parsed = parseCell({ name: "default", type: draft.type }, draft.defaultValue);
    if (!parsed.ok) return { ok: false, issues: [parsed.message] };
    if (parsed.value !== null) candidate.default = parsed.value;
  }
  const result = DataColumnSchema.safeParse(candidate);
  return result.success
    ? { ok: true, column: result.data }
    : {
        ok: false,
        issues: result.error.issues.map(
          (issue) => `${issue.path.join(".") || "column"}: ${issue.message}`,
        ),
      };
}

export function filterOps(column: Pick<DataColumn, "name" | "type">): readonly DataFilterOp[] {
  const builtin = (BUILTIN_NAMES as readonly string[]).includes(column.name);
  const ops: readonly DataFilterOp[] =
    column.type === "text"
      ? DATA_FILTER_OPS
      : column.type === "number" || column.type === "integer" || column.type === "datetime"
        ? ["eq", "neq", "gt", "gte", "lt", "lte", "is"]
        : column.type === "json"
          ? ["is"]
          : ["eq", "neq", "is"];
  return builtin ? ops.filter((op) => op !== "is") : ops;
}

function sortable(columns: readonly DataColumn[], name: string): boolean {
  if ((BUILTIN_NAMES as readonly string[]).includes(name)) return true;
  const column = columns.find((candidate) => candidate.name === name);
  return column !== undefined && column.type !== "json";
}

function shortDate(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function RequestError({ error, title }: { error: DataClientError; title: string }) {
  return (
    <StudioNotice
      role="alert"
      compact
      tone={error.status === 429 || error.code === "encryption_unavailable" ? "warning" : "danger"}
      title={title}
    >
      <p>{error.message}</p>
      {error.issues.length === 0 ? null : (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
          {error.issues.map((issue, index) => (
            <li key={`${String(index)}-${issue}`}>{issue}</li>
          ))}
        </ul>
      )}
    </StudioNotice>
  );
}

export function ConfirmAction({
  label,
  prompt,
  confirmLabel,
  busy = false,
  disabled = false,
  compact = false,
  onConfirm,
}: {
  label: string;
  prompt: string;
  confirmLabel: string;
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button
        type="button"
        className={cn("btn btn-danger-ghost", compact ? "btn-xs" : "btn-sm")}
        disabled={busy || disabled}
        onClick={() => {
          setAsking(true);
        }}
      >
        {label}
      </button>
    );
  return (
    <div
      role="group"
      aria-label={prompt}
      className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2"
    >
      <span className="min-w-0 text-xs text-text text-pretty">{prompt}</span>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          className={cn("btn btn-danger", compact ? "btn-xs" : "btn-sm")}
          disabled={busy}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className={cn("btn btn-ghost", compact ? "btn-xs" : "btn-sm")}
          autoFocus
          onClick={() => {
            setAsking(false);
          }}
        >
          Cancel
        </button>
      </span>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn btn-secondary btn-xs"
        onClick={() => {
          try {
            void navigator.clipboard.writeText(text).then(
              () => {
                setState("copied");
              },
              () => {
                setState("failed");
              },
            );
          } catch {
            setState("failed");
          }
        }}
      >
        {state === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === "copied" ? "Copied" : label}
      </button>
      <span role="status" className={state === "failed" ? "text-xs text-danger" : "sr-only"}>
        {state === "copied"
          ? "Copied to the clipboard."
          : state === "failed"
            ? "The browser blocked copying; select the text and copy it."
            : ""}
      </span>
    </span>
  );
}

function UsageSummary({ usage }: { usage: DataUsage }) {
  const lines = [
    {
      label: "Tables",
      used: usage.tables,
      limit: usage.limits.tables,
      text: `${usage.tables.toLocaleString("en-GB")} of ${usage.limits.tables.toLocaleString("en-GB")}`,
    },
    {
      label: "Rows",
      used: usage.rows,
      limit: usage.limits.rows,
      text: `${usage.rows.toLocaleString("en-GB")} of ${usage.limits.rows.toLocaleString("en-GB")}`,
    },
    {
      label: "Storage",
      used: usage.bytes,
      limit: usage.limits.bytes,
      text: `${formatBytes(usage.bytes)} of ${formatBytes(usage.limits.bytes)}`,
    },
  ];
  return (
    <section aria-labelledby="database-usage" className="flex flex-col gap-3">
      <h3 id="database-usage" className={sectionTitle}>
        Usage
      </h3>
      <dl className="flex flex-col gap-3">
        {lines.map((line) => {
          const share = line.limit <= 0 ? 0 : Math.min(100, (line.used / line.limit) * 100);
          return (
            <div key={line.label} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <dt className="text-text-muted">{line.label}</dt>
                <dd className="text-text tabular">{line.text}</dd>
              </div>
              <div aria-hidden="true" className="h-1 overflow-hidden rounded-xs bg-surface-2">
                <div
                  className={cn("h-full rounded-xs", share >= 90 ? "bg-warning" : "bg-accent")}
                  style={{ width: `${String(share)}%` }}
                />
              </div>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function NameForm({
  label,
  initial = "",
  submitLabel,
  busy,
  disabled = false,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  submitLabel: string;
  busy: boolean;
  disabled?: boolean;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(name.trim());
      }}
    >
      <label htmlFor={`${id}-name`} className="field-label">
        {label}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-name`}
          className="field w-auto min-w-40 flex-1"
          value={name}
          maxLength={48}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          onChange={(event) => {
            setName(event.target.value);
          }}
          placeholder="orders"
        />
        <span className="flex gap-2">
          <button
            type="submit"
            className="btn btn-secondary"
            disabled={busy || disabled || name.trim() === ""}
          >
            {submitLabel}
          </button>
          {onCancel === undefined ? null : (
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
        </span>
      </div>
      <p id={`${id}-hint`} className="field-hint">
        {DATABASE_COPY.tableName}
      </p>
    </form>
  );
}

function checkTableName(
  name: string,
): { ok: true; name: string } | { ok: false; error: DataClientError } {
  const parsed = DataTableNameSchema.safeParse(name);
  return parsed.success
    ? { ok: true, name: parsed.data }
    : {
        ok: false,
        error: localError(
          "This name cannot be used.",
          parsed.error.issues.map((issue) => issue.message),
        ),
      };
}

type PanelState =
  | { kind: "loading" }
  | { kind: "error"; error: DataClientError }
  | { kind: "ready"; overview: DataOverview; refreshError: DataClientError | null };

export function DatabasePanel({ projectId }: { projectId: string }) {
  const client = useMemo(() => createDataClient(), []);
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<DataClientError | null>(null);
  const [created, setCreated] = useState(0);

  useEffect(() => {
    let active = true;
    void client.overview(projectId).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : { kind: "error", error: result.error },
      );
    });
    return () => {
      active = false;
    };
  }, [attempt, client, projectId]);

  const reload = useCallback(() => {
    void client.overview(projectId).then((result) => {
      setState((current) =>
        result.ok
          ? { kind: "ready", overview: result.data, refreshError: null }
          : current.kind === "ready"
            ? { ...current, refreshError: result.error }
            : { kind: "error", error: result.error },
      );
    });
  }, [client, projectId]);

  if (state.kind === "loading")
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-6">
        <span className="sr-only">{DATABASE_COPY.loading}</span>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-16" />
          {[0, 1, 2].map((line) => (
            <span key={line} className="flex flex-col gap-1.5">
              <span className="skeleton h-3 w-full" />
              <span className="skeleton h-1 w-full" />
            </span>
          ))}
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-28" />
          <span className="skeleton h-24 rounded-lg" />
          <span className="skeleton h-9" />
        </div>
      </div>
    );

  if (state.kind === "error") {
    if (state.error.code === "not_available")
      return (
        <StudioNotice role="status" title="Not available here">
          {DATABASE_COPY.unavailable}
        </StudioNotice>
      );
    return (
      <div className="flex flex-col gap-3">
        <RequestError error={state.error} title="The project database could not be loaded" />
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const { overview } = state;
  const current =
    overview.tables.find((table) => table.name === selected) ?? overview.tables[0] ?? null;
  const tablesFull = overview.usage.tables >= overview.usage.limits.tables;

  const createTable = (raw: string) => {
    const checked = checkTableName(raw);
    if (!checked.ok) {
      setCreateError(checked.error);
      return;
    }
    setCreating(true);
    setCreateError(null);
    void client.createTable(projectId, { name: checked.name, columns: [] }).then((result) => {
      setCreating(false);
      if (!result.ok) {
        setCreateError(result.error);
        return;
      }
      setSelected(result.data.table.name);
      setCreated((count) => count + 1);
      reload();
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <UsageSummary usage={overview.usage} />
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest figures could not be loaded" />
      )}
      <section aria-labelledby="database-tables" className="flex flex-col gap-3">
        <h3 id="database-tables" className={sectionTitle}>
          Tables{" "}
          <span className="font-normal text-text-subtle tabular">
            · {overview.usage.tables} of {overview.usage.limits.tables}
          </span>
        </h3>
        {overview.tables.length === 0 ? (
          <p className={emptyState}>{DATABASE_COPY.noTables}</p>
        ) : (
          <ul className={listCard}>
            {overview.tables.map((table) => {
              const active = table.id === current?.id;
              return (
                <li key={table.id}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelected(table.name);
                    }}
                    className={cn(
                      "flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left transition-colors focus-visible:-outline-offset-2",
                      active ? "bg-surface-2" : "hover:bg-surface-2/60",
                    )}
                  >
                    <span className="min-w-0 text-sm font-medium break-all text-text">
                      {table.name}
                    </span>
                    {table.publicRead ? (
                      <span className="badge badge-accent">public read</span>
                    ) : null}
                    {table.ownedRows ? <span className="badge">owned rows</span> : null}
                    <span className="ml-auto text-xs text-text-subtle tabular">
                      {table.rows.toLocaleString("en-GB")} rows · {table.columns.length} columns ·{" "}
                      {formatBytes(table.bytes)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {tablesFull ? (
          <p className="text-xs text-text-muted text-pretty">
            This project holds {overview.usage.limits.tables} tables, the most it can have. Delete
            one to create another.
          </p>
        ) : (
          <NameForm
            key={created}
            label="New table"
            submitLabel={creating ? "Creating…" : "Create table"}
            busy={creating}
            onSubmit={createTable}
          />
        )}
        {createError === null ? null : (
          <RequestError error={createError} title="The table was not created" />
        )}
      </section>
      {current === null ? null : (
        <TableDetail
          key={current.id}
          client={client}
          projectId={projectId}
          table={current}
          tableNames={overview.tables.map((table) => table.name)}
          columnLimit={overview.limits.columns}
          importLimit={overview.limits.importRows}
          onChanged={reload}
          onRenamed={(name) => {
            setSelected(name);
            reload();
          }}
          onDeleted={() => {
            setSelected(null);
            reload();
          }}
        />
      )}
      <DataApiSection
        client={client}
        projectId={projectId}
        overview={overview}
        onChanged={reload}
      />
    </div>
  );
}

function TableDetail({
  client,
  projectId,
  table,
  tableNames,
  columnLimit,
  importLimit,
  onChanged,
  onRenamed,
  onDeleted,
}: {
  client: DataClient;
  projectId: string;
  table: DataTableView;
  tableNames: readonly string[];
  columnLimit: number;
  importLimit: number;
  onChanged: () => void;
  onRenamed: (name: string) => void;
  onDeleted: () => void;
}) {
  const id = useId();
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [rowsToken, setRowsToken] = useState(0);

  const rename = (raw: string) => {
    if (raw === table.name) {
      setRenaming(false);
      return;
    }
    const checked = checkTableName(raw);
    if (!checked.ok) {
      setError({ title: "The table was not renamed", error: checked.error });
      return;
    }
    setBusy(true);
    setError(null);
    void client.updateTable(projectId, table.name, { name: checked.name }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The table was not renamed", error: result.error });
        return;
      }
      setRenaming(false);
      onRenamed(result.data.table.name);
    });
  };

  const changeSetting = (change: { publicRead: boolean } | { ownedRows: boolean }) => {
    setBusy(true);
    setError(null);
    void client.updateTable(projectId, table.name, change).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The setting was not changed", error: result.error });
        return;
      }
      onChanged();
    });
  };

  const remove = () => {
    setBusy(true);
    setError(null);
    void client.deleteTable(projectId, table.name).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The table was not deleted", error: result.error });
        return;
      }
      onDeleted();
    });
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="card flex min-w-0 flex-col gap-6 p-3 sm:p-4"
    >
      <header className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 id={`${id}-title`} className="min-w-0 text-sm font-medium break-all text-text">
            {table.name}
          </h3>
          <span className="text-xs text-text-subtle tabular">
            {table.rows.toLocaleString("en-GB")} rows · {formatBytes(table.bytes)}
          </span>
        </div>
        {renaming ? (
          <NameForm
            label="Rename table"
            initial={table.name}
            submitLabel={busy ? "Saving…" : "Save name"}
            busy={busy}
            onSubmit={rename}
            onCancel={() => {
              setRenaming(false);
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => {
                setRenaming(true);
              }}
            >
              Rename
            </button>
            <ConfirmAction
              label="Delete table"
              prompt={`Delete ${table.name} and its ${table.rows.toLocaleString("en-GB")} rows? This cannot be undone.`}
              confirmLabel="Delete table"
              busy={busy}
              onConfirm={remove}
            />
          </div>
        )}
        <label className="flex items-start gap-2 text-sm text-text">
          <input
            type="checkbox"
            className={checkbox}
            checked={table.publicRead}
            disabled={busy}
            aria-describedby={`${id}-public`}
            onChange={(event) => {
              changeSetting({ publicRead: event.target.checked });
            }}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            Public read
            <span id={`${id}-public`} className="text-xs text-text-muted text-pretty">
              {DATABASE_COPY.publicRead}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-text">
          <input
            type="checkbox"
            className={checkbox}
            checked={table.ownedRows}
            disabled={busy}
            aria-describedby={`${id}-owned`}
            onChange={(event) => {
              changeSetting({ ownedRows: event.target.checked });
            }}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            {DATABASE_COPY.ownedRowsLabel}
            <span id={`${id}-owned`} className="text-xs text-text-muted text-pretty">
              {DATABASE_COPY.ownedRows}
            </span>
          </span>
        </label>
        {error === null ? null : <RequestError error={error.error} title={error.title} />}
      </header>
      <ColumnsEditor
        client={client}
        projectId={projectId}
        table={table}
        tableNames={tableNames}
        columnLimit={columnLimit}
        onChanged={onChanged}
      />
      <RowsGrid
        client={client}
        projectId={projectId}
        table={table}
        reloadToken={rowsToken}
        onChanged={onChanged}
      />
      <CsvImport
        client={client}
        projectId={projectId}
        table={table}
        importLimit={importLimit}
        onImported={() => {
          setRowsToken((count) => count + 1);
          onChanged();
        }}
      />
    </section>
  );
}

function ColumnsEditor({
  client,
  projectId,
  table,
  tableNames,
  columnLimit,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  table: DataTableView;
  tableNames: readonly string[];
  columnLimit: number;
  onChanged: () => void;
}) {
  const id = useId();
  const [editing, setEditing] = useState<{ mode: "add" } | { mode: "edit"; name: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const full = table.columns.length >= columnLimit;

  const submit = (draft: ColumnDraft, previous: string | null) => {
    const title = previous === null ? "The column was not added" : "The column was not saved";
    const parsed = columnFromDraft(draft);
    if (!parsed.ok) {
      setError({ title, error: localError("Some settings are not valid.", parsed.issues) });
      return;
    }
    setBusy(true);
    setError(null);
    const work =
      previous === null
        ? client.addColumn(projectId, table.name, parsed.column)
        : client.updateColumn(projectId, table.name, previous, parsed.column);
    void work.then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title, error: result.error });
        return;
      }
      setEditing(null);
      onChanged();
    });
  };

  const remove = (name: string) => {
    setBusy(true);
    setError(null);
    void client.removeColumn(projectId, table.name, name).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The column was not removed", error: result.error });
        return;
      }
      onChanged();
    });
  };

  return (
    <section aria-labelledby={`${id}-columns`} className="flex min-w-0 flex-col gap-3">
      <h4 id={`${id}-columns`} className={subsectionTitle}>
        Columns{" "}
        <span className="font-normal text-text-subtle tabular">
          · {table.columns.length} of {columnLimit}
        </span>
      </h4>
      {table.columns.length === 0 ? (
        <p className={emptyState}>{DATABASE_COPY.noColumns}</p>
      ) : (
        <ul className={listCard}>
          {table.columns.map((column) => (
            <li key={column.name} className="flex min-w-0 flex-col gap-2 px-3 py-2">
              {editing?.mode === "edit" && editing.name === column.name ? (
                <ColumnForm
                  initial={columnDraft(column)}
                  tableNames={tableNames}
                  submitLabel={busy ? "Saving…" : "Save column"}
                  busy={busy}
                  onSubmit={(draft) => {
                    submit(draft, column.name);
                  }}
                  onCancel={() => {
                    setEditing(null);
                  }}
                />
              ) : (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="mr-1 min-w-0 text-sm break-all text-text">{column.name}</span>
                  <span className="badge">
                    {TYPE_LABELS[column.type]}
                    {column.references === undefined ? "" : ` → ${column.references}`}
                  </span>
                  {column.required ? <span className="badge">required</span> : null}
                  {column.unique ? <span className="badge">unique</span> : null}
                  {column.default === undefined || column.default === null ? null : (
                    <span className="badge max-w-48">
                      <span className="truncate">
                        default {displayCell(column, column.default)}
                      </span>
                    </span>
                  )}
                  <span className="ml-auto flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      disabled={busy}
                      aria-label={`Edit column ${column.name}`}
                      onClick={() => {
                        setError(null);
                        setEditing({ mode: "edit", name: column.name });
                      }}
                    >
                      Edit
                    </button>
                    <ConfirmAction
                      compact
                      label="Remove"
                      prompt={`Remove ${column.name} and every value in it?`}
                      confirmLabel="Remove column"
                      busy={busy}
                      onConfirm={() => {
                        remove(column.name);
                      }}
                    />
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing?.mode === "add" ? (
        <div className="rounded-lg border border-border bg-surface-2/40 p-3">
          <ColumnForm
            initial={columnDraft()}
            tableNames={tableNames}
            submitLabel={busy ? "Adding…" : "Add column"}
            busy={busy}
            onSubmit={(draft) => {
              submit(draft, null);
            }}
            onCancel={() => {
              setEditing(null);
            }}
          />
        </div>
      ) : full ? (
        <p className="text-xs text-text-muted text-pretty">
          This table has {columnLimit} columns, the most a table can hold.
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-sm self-start"
          disabled={busy}
          onClick={() => {
            setError(null);
            setEditing({ mode: "add" });
          }}
        >
          Add a column
        </button>
      )}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}

function ColumnForm({
  initial,
  tableNames,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: ColumnDraft;
  tableNames: readonly string[];
  submitLabel: string;
  busy: boolean;
  onSubmit: (draft: ColumnDraft) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<ColumnDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };
  const showDefault = draft.type !== "reference" && !draft.unique;
  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="field-label">
            Name
          </label>
          <input
            id={`${id}-name`}
            className="field"
            value={draft.name}
            maxLength={48}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              set({ name: event.target.value });
            }}
            placeholder="price"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-type`} className="field-label">
            Type
          </label>
          <select
            id={`${id}-type`}
            className="field"
            value={draft.type}
            onChange={(event) => {
              const type = DATA_COLUMN_TYPES.find((candidate) => candidate === event.target.value);
              if (type === undefined) return;
              set({
                type,
                defaultValue: "",
                unique: type === "json" ? false : draft.unique,
              });
            }}
          >
            {DATA_COLUMN_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {draft.type === "reference" ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-references`} className="field-label">
            Points to table
          </label>
          <select
            id={`${id}-references`}
            className="field"
            value={draft.references}
            onChange={(event) => {
              set({ references: event.target.value });
            }}
          >
            <option value="">Choose a table</option>
            {tableNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-text">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-accent"
            checked={draft.required}
            onChange={(event) => {
              set({ required: event.target.checked });
            }}
          />
          Required
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-accent"
            checked={draft.unique}
            disabled={draft.type === "json"}
            onChange={(event) => {
              set({ unique: event.target.checked, defaultValue: "" });
            }}
          />
          Unique
        </label>
      </div>
      {showDefault ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-default`} className="field-label">
            Default (optional)
          </label>
          {draft.type === "boolean" ? (
            <select
              id={`${id}-default`}
              className="field"
              value={draft.defaultValue}
              onChange={(event) => {
                set({ defaultValue: event.target.value });
              }}
            >
              <option value="">No default</option>
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          ) : draft.type === "json" ? (
            <textarea
              id={`${id}-default`}
              className="field field-area font-mono text-xs"
              value={draft.defaultValue}
              spellCheck={false}
              onChange={(event) => {
                set({ defaultValue: event.target.value });
              }}
              placeholder='{"tags": []}'
            />
          ) : (
            <input
              id={`${id}-default`}
              className="field"
              type={
                draft.type === "number" || draft.type === "integer"
                  ? "number"
                  : draft.type === "datetime"
                    ? "datetime-local"
                    : "text"
              }
              step={draft.type === "integer" ? 1 : draft.type === "number" ? "any" : undefined}
              value={draft.defaultValue}
              onChange={(event) => {
                set({ defaultValue: event.target.value });
              }}
            />
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={busy || draft.name.trim() === ""}
        >
          {submitLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CellInput({
  column,
  value,
  disabled,
  onChange,
}: {
  column: DataColumn;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const label = `${column.name}, ${TYPE_LABELS[column.type]}${column.required ? ", required" : ""}`;
  switch (column.type) {
    case "boolean":
      return (
        <input
          type="checkbox"
          aria-label={label}
          className="size-4 accent-accent"
          checked={value === "true"}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.checked ? "true" : "false");
          }}
        />
      );
    case "number":
    case "integer":
      return (
        <input
          type="number"
          aria-label={label}
          className={cn(cellField, "min-w-24 text-right tabular")}
          step={column.type === "integer" ? 1 : "any"}
          inputMode={column.type === "integer" ? "numeric" : "decimal"}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
    case "datetime":
      return (
        <input
          type="datetime-local"
          aria-label={label}
          className={cn(cellField, "min-w-44")}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
    case "json":
      return (
        <textarea
          aria-label={label}
          rows={2}
          spellCheck={false}
          className={cn(cellField, "h-auto min-w-48 py-1 font-mono")}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
    case "reference":
      return (
        <input
          type="text"
          aria-label={label}
          className={cn(cellField, "min-w-68 font-mono")}
          placeholder="Row id"
          spellCheck={false}
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
    case "text":
      return (
        <input
          type="text"
          aria-label={label}
          className={cellField}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
  }
}

function FilterRow({
  columns,
  active,
  onApply,
  onClear,
}: {
  columns: readonly DataColumn[];
  active: RowFilter | null;
  onApply: (filter: RowFilter) => void;
  onClear: () => void;
}) {
  const id = useId();
  const options = [...columns, ...BUILTIN_COLUMNS];
  const [columnName, setColumnName] = useState(active?.column ?? options[0]?.name ?? "id");
  const [op, setOp] = useState<DataFilterOp>(active?.op ?? "eq");
  const [value, setValue] = useState(active?.value ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const target = options.find((column) => column.name === columnName) ?? options[0];
  if (target === undefined) return null;
  const ops = filterOps(target);
  const currentOp = ops.includes(op) ? op : (ops[0] ?? "eq");

  const apply = () => {
    if (currentOp === "is") {
      onApply({ column: target.name, op: "is", value: value === "notnull" ? "notnull" : "null" });
      setProblem(null);
      return;
    }
    const raw = value.trim();
    if (raw === "" && target.type !== "boolean") {
      setProblem("Type a value to filter by.");
      return;
    }
    const converted =
      target.type === "datetime"
        ? fromLocalInput(raw)
        : target.type === "boolean"
          ? raw === "false"
            ? "false"
            : "true"
          : raw;
    if (converted === null) {
      setProblem("Choose a date and time.");
      return;
    }
    setProblem(null);
    onApply({ column: target.name, op: currentOp, value: converted });
  };

  return (
    <form
      className="flex min-w-0 flex-wrap items-end gap-2"
      aria-label="Filter rows"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <div className="flex min-w-28 flex-1 flex-col gap-1.5">
        <label htmlFor={`${id}-column`} className="field-label">
          Column
        </label>
        <select
          id={`${id}-column`}
          className="field"
          value={target.name}
          onChange={(event) => {
            setColumnName(event.target.value);
            setValue("");
          }}
        >
          {options.map((column) => (
            <option key={column.name} value={column.name}>
              {column.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex min-w-28 flex-1 flex-col gap-1.5">
        <label htmlFor={`${id}-op`} className="field-label">
          Condition
        </label>
        <select
          id={`${id}-op`}
          className="field"
          value={currentOp}
          onChange={(event) => {
            const next = DATA_FILTER_OPS.find((candidate) => candidate === event.target.value);
            if (next === undefined) return;
            setOp(next);
            setValue("");
          }}
        >
          {ops.map((candidate) => (
            <option key={candidate} value={candidate}>
              {FILTER_LABELS[candidate]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex min-w-32 flex-2 flex-col gap-1.5">
        <label htmlFor={`${id}-value`} className="field-label">
          Value
        </label>
        {currentOp === "is" ? (
          <select
            id={`${id}-value`}
            className="field"
            value={value === "notnull" ? "notnull" : "null"}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          >
            <option value="null">empty</option>
            <option value="notnull">not empty</option>
          </select>
        ) : target.type === "boolean" ? (
          <select
            id={`${id}-value`}
            className="field"
            value={value === "false" ? "false" : "true"}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          >
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        ) : (
          <input
            id={`${id}-value`}
            className={cn("field", target.type === "reference" ? "font-mono" : "")}
            type={
              target.type === "number" || target.type === "integer"
                ? "number"
                : target.type === "datetime"
                  ? "datetime-local"
                  : "text"
            }
            step={target.type === "number" ? "any" : undefined}
            value={value}
            spellCheck={false}
            aria-describedby={problem === null ? undefined : `${id}-problem`}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        )}
      </div>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-secondary">
          Filter
        </button>
        {active === null ? null : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setValue("");
              setProblem(null);
              onClear();
            }}
          >
            Clear
          </button>
        )}
      </div>
      {problem === null ? null : (
        <p id={`${id}-problem`} role="alert" className="w-full text-xs text-danger">
          {problem}
        </p>
      )}
    </form>
  );
}

interface GridQuery {
  offset: number;
  sort: { column: string; desc: boolean };
  filter: RowFilter | null;
}

interface Editing {
  rowId: string | null;
  draft: Drafts;
  original: Drafts | null;
}

function RowsGrid({
  client,
  projectId,
  table,
  reloadToken,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  table: DataTableView;
  reloadToken: number;
  onChanged: () => void;
}) {
  const id = useId();
  const columns = table.columns;
  const owned = table.ownedRows;
  const [query, setQuery] = useState<GridQuery>({ offset: 0, sort: DEFAULT_SORT, filter: null });
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; page: RowPage } | null>(null);
  const [loadError, setLoadError] = useState<{ key: string; error: DataClientError } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [status, setStatus] = useState("");

  const sort = sortable(columns, query.sort.column) ? query.sort : DEFAULT_SORT;
  const wanted = query.filter;
  const filter =
    wanted !== null &&
    [...columns, ...BUILTIN_COLUMNS].some((column) => column.name === wanted.column)
      ? wanted
      : null;
  const columnKey = columns.map((column) => `${column.name}:${column.type}`).join(",");
  const tableName = table.name;
  const offset = query.offset;
  const sortColumn = sort.column;
  const sortDesc = sort.desc;
  const filterColumn = filter?.column ?? null;
  const filterOp = filter?.op ?? null;
  const filterValue = filter?.value ?? null;
  const key = JSON.stringify([
    tableName,
    columnKey,
    offset,
    sortColumn,
    sortDesc,
    filterColumn,
    filterOp,
    filterValue,
    refresh,
    reloadToken,
  ]);

  useEffect(() => {
    let active = true;
    const filters =
      filterColumn === null || filterOp === null || filterValue === null
        ? []
        : [{ column: filterColumn, op: filterOp, value: filterValue }];
    void client
      .listRows(projectId, tableName, {
        limit: PAGE_SIZE,
        offset,
        sort: { column: sortColumn, desc: sortDesc },
        filters,
      })
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setLoaded({ key, page: result.data });
          setLoadError(null);
        } else setLoadError({ key, error: result.error });
      });
    return () => {
      active = false;
    };
  }, [
    client,
    projectId,
    tableName,
    offset,
    sortColumn,
    sortDesc,
    filterColumn,
    filterOp,
    filterValue,
    key,
  ]);

  const page = loaded?.page ?? null;
  const loading = loaded?.key !== key && loadError?.key !== key;
  const rows = page?.rows ?? [];
  const total = page?.total ?? 0;

  const toggleSort = (column: string) => {
    setQuery((current) => ({
      ...current,
      offset: 0,
      sort: sort.column === column ? { column, desc: !sort.desc } : { column, desc: false },
    }));
  };

  const save = () => {
    if (editing === null) return;
    const title = editing.rowId === null ? "The row was not added" : "The row was not saved";
    const payload = rowPayload(columns, editing.draft, editing.original);
    if (!payload.ok) {
      setError({ title, error: localError("Some values are not valid.", payload.issues) });
      return;
    }
    if (editing.rowId !== null && Object.keys(payload.row).length === 0) {
      setEditing(null);
      return;
    }
    setBusy(true);
    setError(null);
    const rowId = editing.rowId;
    const work =
      rowId === null
        ? client.insertRow(projectId, tableName, payload.row)
        : client.updateRow(projectId, tableName, rowId, payload.row);
    void work.then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title, error: result.error });
        return;
      }
      setEditing(null);
      setStatus(rowId === null ? "Row added." : "Row saved.");
      setRefresh((count) => count + 1);
      onChanged();
    });
  };

  const remove = (rowId: string) => {
    setBusy(true);
    setError(null);
    void client.deleteRow(projectId, tableName, rowId).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The row was not deleted", error: result.error });
        return;
      }
      setStatus("Row deleted.");
      setRefresh((count) => count + 1);
      onChanged();
    });
  };

  const header = (name: string, label: string) => {
    const canSort = sortable(columns, name);
    const sorted = sort.column === name;
    return (
      <th
        key={name}
        scope="col"
        aria-sort={sorted ? (sort.desc ? "descending" : "ascending") : undefined}
      >
        {canSort ? (
          <button
            type="button"
            className={cn(
              "-mx-1 inline-flex h-6 items-center gap-1 rounded-xs px-1 transition-colors hover:bg-surface-2 hover:text-text",
              sorted ? "text-text" : "",
            )}
            onClick={() => {
              toggleSort(name);
            }}
          >
            {label}
            {sorted ? (
              sort.desc ? (
                <ArrowDown className="size-3" aria-hidden="true" />
              ) : (
                <ArrowUp className="size-3" aria-hidden="true" />
              )
            ) : null}
            <span className="sr-only">
              {sorted ? `, sorted ${sort.desc ? "descending" : "ascending"}` : ", sort"}
            </span>
          </button>
        ) : (
          <span>{label}</span>
        )}
      </th>
    );
  };

  const editRow = (current: Editing, row: DataRow | null) => (
    <tr key={row?.id ?? "new"} className="bg-accent-soft/40">
      <td className={cn("text-xs text-text-subtle", row === null ? "" : "font-mono")}>
        {row === null ? "new" : row.id.slice(0, 8)}
      </td>
      {owned ? (
        <td>
          <OwnerCell value={row === null ? null : row.owner_id} />
        </td>
      ) : null}
      {columns.map((column) => (
        <td key={column.name}>
          <CellInput
            column={column}
            value={current.draft[column.name] ?? ""}
            disabled={busy}
            onChange={(next) => {
              setEditing((latest) =>
                latest === null
                  ? latest
                  : { ...latest, draft: { ...latest.draft, [column.name]: next } },
              );
            }}
          />
        </td>
      ))}
      <td className="text-xs whitespace-nowrap text-text-subtle tabular">
        {row === null ? "" : displayCell({ type: "datetime" }, row.created_at)}
      </td>
      <td>
        <span className="flex gap-1">
          <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={save}>
            {busy ? "Saving…" : row === null ? "Add" : "Save"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={busy}
            onClick={() => {
              setEditing(null);
              setError(null);
            }}
          >
            Cancel
          </button>
        </span>
      </td>
    </tr>
  );

  return (
    <section aria-labelledby={`${id}-rows`} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${id}-rows`} className={subsectionTitle}>
          Rows
        </h4>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy || editing !== null}
          onClick={() => {
            setError(null);
            setEditing({ rowId: null, draft: rowDrafts(columns, null), original: null });
          }}
        >
          Add a row
        </button>
      </div>
      <FilterRow
        columns={columns}
        active={filter}
        onApply={(next) => {
          setQuery((current) => ({ ...current, offset: 0, filter: next }));
        }}
        onClear={() => {
          setQuery((current) => ({ ...current, offset: 0, filter: null }));
        }}
      />
      {loadError?.key === key ? (
        <RequestError error={loadError.error} title="The rows could not be loaded" />
      ) : null}
      <div className="min-w-0 overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="table-ui min-w-max">
          <caption className="sr-only">
            Rows of {tableName}, sorted by {sort.column} {sort.desc ? "descending" : "ascending"}
          </caption>
          <thead className="bg-surface-2/60">
            <tr>
              {header("id", "id")}
              {owned ? header("owner_id", "owner_id") : null}
              {columns.map((column) => header(column.name, column.name))}
              {header("created_at", "created_at")}
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {editing !== null && editing.rowId === null ? editRow(editing, null) : null}
            {rows.length === 0 && editing?.rowId !== null ? (
              <tr>
                <td colSpan={columns.length + (owned ? 4 : 3)} className="text-text-muted">
                  {page === null && loading ? (
                    <span className="flex flex-col gap-2">
                      <span className="sr-only">Loading rows…</span>
                      <span aria-hidden="true" className="skeleton h-4 w-48 max-w-full" />
                      <span aria-hidden="true" className="skeleton h-4 w-32 max-w-full" />
                    </span>
                  ) : page === null ? (
                    "No rows to show."
                  ) : filter === null ? (
                    "No rows yet."
                  ) : (
                    "No rows match this filter."
                  )}
                </td>
              </tr>
            ) : null}
            {rows.map((row) =>
              editing !== null && editing.rowId === row.id ? (
                editRow(editing, row)
              ) : (
                <tr key={row.id}>
                  <td>
                    <code
                      className="block max-w-22 truncate font-mono text-xs text-text-subtle select-all"
                      title={row.id}
                    >
                      {row.id}
                    </code>
                  </td>
                  {owned ? (
                    <td>
                      <OwnerCell value={row.owner_id} />
                    </td>
                  ) : null}
                  {columns.map((column) => {
                    const shown = displayCell(column, row[column.name]);
                    return (
                      <td
                        key={column.name}
                        className={cn(
                          "max-w-64",
                          column.type === "number" || column.type === "integer"
                            ? "text-right tabular"
                            : "",
                          column.type === "json" || column.type === "reference"
                            ? "font-mono text-xs"
                            : "",
                        )}
                      >
                        {shown === "" ? (
                          <span className="text-text-subtle">
                            <span aria-hidden="true">–</span>
                            <span className="sr-only">empty</span>
                          </span>
                        ) : (
                          <span className="block truncate" title={shown}>
                            {shown}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="text-xs whitespace-nowrap text-text-subtle tabular">
                    {displayCell({ type: "datetime" }, row.created_at)}
                  </td>
                  <td>
                    <span className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={busy || editing !== null}
                        aria-label={`Edit row ${row.id}`}
                        onClick={() => {
                          setError(null);
                          const original = rowDrafts(columns, row);
                          setEditing({ rowId: row.id, draft: original, original });
                        }}
                      >
                        Edit
                      </button>
                      <ConfirmAction
                        compact
                        label="Delete"
                        prompt="Delete this row?"
                        confirmLabel="Delete row"
                        busy={busy}
                        disabled={editing !== null}
                        onConfirm={() => {
                          remove(row.id);
                        }}
                      />
                    </span>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-xs text-text-muted tabular">
          {page === null
            ? loading
              ? "Loading rows…"
              : ""
            : total === 0
              ? "No rows"
              : `Rows ${(offset + 1).toLocaleString("en-GB")}–${Math.min(offset + rows.length, total).toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")}`}
          {page !== null && loading ? " · updating…" : ""}
          {status === "" ? "" : ` · ${status}`}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={offset === 0 || loading}
            onClick={() => {
              setQuery((current) => ({ ...current, offset: Math.max(0, offset - PAGE_SIZE) }));
            }}
          >
            <ChevronLeft aria-hidden="true" />
            Previous
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={offset + PAGE_SIZE >= total || loading}
            onClick={() => {
              setQuery((current) => ({ ...current, offset: offset + PAGE_SIZE }));
            }}
          >
            Next
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}

function OwnerCell({ value }: { value: DataValue | undefined }) {
  if (typeof value !== "string" || value === "")
    return (
      <span className="text-text-subtle">
        <span aria-hidden="true">–</span>
        <span className="sr-only">no owner</span>
      </span>
    );
  return (
    <code
      className="block max-w-22 truncate font-mono text-xs text-text-subtle select-all"
      title={value}
    >
      {value}
    </code>
  );
}

function CsvImport({
  client,
  projectId,
  table,
  importLimit,
  onImported,
}: {
  client: DataClient;
  projectId: string;
  table: DataTableView;
  importLimit: number;
  onImported: () => void;
}) {
  const id = useId();
  const csv = useCsvPick();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DataClientError | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const upload = () => {
    if (csv.state.kind !== "ready") return;
    setBusy(true);
    setError(null);
    setResult(null);
    void client.importCsv(projectId, table.name, csv.state.preview.upload).then((reply) => {
      setBusy(false);
      if (!reply.ok) {
        setError(reply.error);
        return;
      }
      csv.clear();
      const skipped =
        reply.data.skippedColumns.length === 0
          ? ""
          : ` Skipped columns this table does not have: ${reply.data.skippedColumns.join(", ")}.`;
      setResult(
        `Imported ${reply.data.imported.toLocaleString("en-GB")} row${reply.data.imported === 1 ? "" : "s"} into ${table.name}.${skipped}`,
      );
      onImported();
    });
  };

  return (
    <section aria-labelledby={`${id}-csv`} className="flex min-w-0 flex-col gap-3">
      <h4 id={`${id}-csv`} className={subsectionTitle}>
        CSV
      </h4>
      <p className="text-xs text-text-muted text-pretty">
        {table.columns.length === 0
          ? "This table is empty, so the CSV header becomes its columns."
          : DATABASE_COPY.importIntro}{" "}
        At most {importLimit.toLocaleString("en-GB")} rows per file.
      </p>
      <div className="flex flex-wrap gap-2">
        <CsvButton
          label="Choose a CSV"
          disabled={busy}
          onPick={(file) => {
            setError(null);
            setResult(null);
            void csv.pick(file);
          }}
        />
        {csv.state.kind === "ready" ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={upload}>
            {busy ? <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" /> : null}
            {busy ? "Importing…" : `Import ${csv.state.preview.rows.toLocaleString("en-GB")} rows`}
          </button>
        ) : null}
        <a
          href={exportPath(projectId, table.name)}
          download={`${table.name}.csv`}
          className="btn btn-ghost btn-sm"
        >
          Export CSV
        </a>
      </div>
      <CsvPreviewCard state={csv.state} onClear={csv.clear} />
      <p role="status" className={result === null ? "sr-only" : "text-xs text-success"}>
        {result ?? ""}
      </p>
      {error === null ? null : <RequestError error={error} title="The CSV was not imported" />}
    </section>
  );
}

function KeyRow({
  dataKey,
  now,
  busy,
  onRevoke,
}: {
  dataKey: DataKeyView;
  now: number;
  busy: boolean;
  onRevoke: (keyId: string) => void;
}) {
  const revoked = dataKey.revokedAt !== null;
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={cn(
            "min-w-0 text-sm font-medium break-words",
            revoked ? "text-text-subtle" : "text-text",
          )}
        >
          {dataKey.name}
        </span>
        <code className="font-mono text-xs text-text-subtle">{dataKey.prefix}…</code>
        {revoked ? (
          <span className="badge badge-danger">revoked</span>
        ) : (
          <span className="badge badge-success">live</span>
        )}
        {revoked ? null : (
          <span className="ml-auto">
            <ConfirmAction
              compact
              label="Revoke"
              prompt="Revoke this key? Apps using it lose access at once."
              confirmLabel="Revoke key"
              busy={busy}
              onConfirm={() => {
                onRevoke(dataKey.id);
              }}
            />
          </span>
        )}
      </div>
      <p className="text-xs text-text-subtle">
        Created {shortDate(dataKey.createdAt)} ·{" "}
        {dataKey.lastUsedAt === null
          ? "never used"
          : `last used ${relativeTime(dataKey.lastUsedAt, now)}`}
        {dataKey.revokedAt === null ? "" : ` · revoked ${shortDate(dataKey.revokedAt)}`}
      </p>
    </li>
  );
}

function DataApiSection({
  client,
  projectId,
  overview,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  overview: DataOverview;
  onChanged: () => void;
}) {
  const id = useId();
  const now = useNow(true, 60_000);
  const [name, setName] = useState("");
  const [saveForBuilds, setSaveForBuilds] = useState(true);
  const [created, setCreated] = useState<KeyCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const live = overview.keys.filter((key) => key.revokedAt === null).length;
  const full = live >= overview.limits.keys;
  const saving = saveForBuilds && overview.encryption;

  const create = () => {
    const trimmed = name.trim();
    if (trimmed === "") return;
    setBusy(true);
    setError(null);
    setCreated(null);
    void client.createKey(projectId, { name: trimmed, saveForBuilds: saving }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The key was not created", error: result.error });
        return;
      }
      setName("");
      setCreated(result.data);
      onChanged();
    });
  };

  const revoke = (keyId: string) => {
    setBusy(true);
    setError(null);
    void client.revokeKey(projectId, keyId).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError({ title: "The key was not revoked", error: result.error });
        return;
      }
      onChanged();
    });
  };

  return (
    <section
      aria-labelledby={`${id}-api`}
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-6"
    >
      <h3 id={`${id}-api`} className={sectionTitle}>
        Data API{" "}
        <span className="font-normal text-text-subtle tabular">
          · {live} of {overview.limits.keys} live keys
        </span>
      </h3>
      <p className="text-xs text-text-muted text-pretty">{DATABASE_COPY.dataApi}</p>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="field-label">Data URL</span>
        <div className="flex min-w-0 items-start gap-2">
          <code className={cn(codeBlock, "flex-1")}>{overview.dataUrl}</code>
          <CopyButton text={overview.dataUrl} label="Copy URL" />
        </div>
      </div>
      {overview.keys.length === 0 ? (
        <p className={emptyState}>No keys yet.</p>
      ) : (
        <ul aria-label="Data API keys" className={listCard}>
          {overview.keys.map((key) => (
            <KeyRow key={key.id} dataKey={key} now={now} busy={busy} onRevoke={revoke} />
          ))}
        </ul>
      )}
      {created === null ? null : (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3">
          <p role="status" className="flex items-center gap-2 text-sm font-medium text-text">
            <KeyRound className="size-4 shrink-0 text-warning" aria-hidden="true" />
            Copy {created.key.name} now
          </p>
          <p className="text-xs text-text-muted text-pretty">{DATABASE_COPY.keyOnce}</p>
          <div className="flex min-w-0 items-start gap-2">
            <code className={cn(codeBlock, "flex-1 bg-surface")}>{created.secret}</code>
            <CopyButton text={created.secret} label="Copy key" />
          </div>
          <p className="min-w-0 text-xs text-text-muted">
            Data URL: <code className="font-mono break-all text-text">{created.dataUrl}</code>
          </p>
          <p className="text-xs text-text-muted text-pretty">
            {created.savedForBuilds
              ? "Saved as DELEGATE_DATA_KEY and DELEGATE_DATA_URL, so builds and deploys of this project use it."
              : "Not saved for builds. Set DELEGATE_DATA_KEY and DELEGATE_DATA_URL in your deployment yourself."}
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm self-start"
            onClick={() => {
              setCreated(null);
            }}
          >
            I have copied it
          </button>
        </div>
      )}
      {full ? (
        <p className="text-xs text-text-muted text-pretty">
          This project has {overview.limits.keys} live keys, the most it can have. Revoke one to
          create another.
        </p>
      ) : (
        <form
          className="flex min-w-0 flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <label htmlFor={`${id}-key-name`} className="field-label">
            New key name
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={`${id}-key-name`}
              className="field w-auto min-w-40 flex-1"
              value={name}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="Production site"
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={busy || name.trim() === ""}
            >
              {busy ? "Creating…" : "Create key"}
            </button>
          </div>
          <label className="mt-1.5 flex items-start gap-2 text-sm text-text">
            <input
              type="checkbox"
              className={checkbox}
              checked={saving}
              disabled={!overview.encryption}
              aria-describedby={overview.encryption ? undefined : `${id}-encryption`}
              onChange={(event) => {
                setSaveForBuilds(event.target.checked);
              }}
            />
            {DATABASE_COPY.saveForBuilds}
          </label>
          {overview.encryption ? null : (
            <p id={`${id}-encryption`} className="field-hint text-pretty">
              {DATABASE_COPY.encryptionOff}
            </p>
          )}
        </form>
      )}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
