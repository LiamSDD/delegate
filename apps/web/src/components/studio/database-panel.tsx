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
  type DataKeyAccess,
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
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";

import {
  createDataClient,
  exportPath,
  projectExportPath,
  type DataClient,
  type DataClientError,
  type DataOverview,
  type KeyCreated,
  type RowFilter,
  type RowPage,
} from "@/lib/studio/data-client";
import { EmptyState, Stat } from "@/components/ui/page";
import { formatBytes, relativeTime } from "@/lib/studio/labels";
import { cn } from "@/lib/utils";

import { useNow } from "../run/primitives";
import { CsvButton, CsvPreviewCard, useCsvPick } from "./csv-preview";
import { QueryRunner, ReferenceInput, SchemaView, useReferenceLabels } from "./data-explore";
import { StudioNotice } from "./notice";

export const DATABASE_COPY = {
  loading: "Loading tables…",
  unavailable: "The project database is not available on this deployment.",
  noTables: "No tables yet. Create one, then add columns or import a CSV.",
  tableName: "Lowercase letters, digits and underscores, starting with a letter.",
  publicRead:
    "Anyone, signed in or not, can read every row from the Data API without a key. Adding, changing and deleting rows still needs a key or, with owned rows, the row's owner.",
  ownedRowsLabel: "Rows belong to the signed-in app user",
  ownedRows:
    "App users add rows they own and change or delete only their own. Unless the table is public, they read only their own rows too. The project key sees every row.",
  confirmPublic: (table: string) =>
    `Make every row of ${table} readable by anyone on the internet, without a key?`,
  confirmPublicOwned: (table: string) =>
    `Make every row of ${table} readable by anyone on the internet, including the rows app users own? Signed-in app users will also see everyone's rows.`,
  noColumns:
    "No columns yet. Add one, or import a CSV and its header becomes the columns of this empty table.",
  importIntro: "CSV columns are matched to this table's columns by name; others are skipped.",
  dataApi:
    "Your app's server reads and writes these tables over HTTPS, sending a project key as a Bearer token. Keep keys on your server and never put one in browser code: anyone who sees a key can use it.",
  publicInsertLabel: "Public insert",
  publicInsert:
    "Anyone can add a row without a key, for example from a sign-up or contact form, up to 30 an hour from one address. They cannot read, change or delete rows.",
  readOnly: "Read only: lists and reads rows, and cannot add, change or delete them.",
  readWrite: "Read and write: full access to the tables it covers.",
  allTables: "All tables and file storage",
  someTables: "Only the tables chosen below (no file storage)",
  keyOnce: "Delegate keeps only a hash of this key, so this is the only time it is shown.",
  saveForBuilds: "Also save as DELEGATE_DATA_KEY for builds and deploys",
  noBuildsKey:
    "Builds and deploys from Delegate get no data key now. Create a key with “Also save as DELEGATE_DATA_KEY” on, or set DELEGATE_DATA_KEY in your deployment yourself.",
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

const listBox =
  "flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface";

const checkbox = "mt-0.5 size-4 shrink-0 accent-accent";

const codeBlock = "code-block block min-w-0 text-xs break-all whitespace-pre-wrap select-all";

const detailSection = "border-t border-border p-3 @sm:p-4";

export const panelEmpty = "px-4 py-6";

export const tileButton =
  "card card-interactive flex h-full w-full min-w-0 flex-col items-start gap-1.5 p-3 text-left aria-pressed:border-ink aria-pressed:ring-1 aria-pressed:ring-ink";

export function usageShare(used: number, limit: number): number {
  return limit <= 0 ? 0 : Math.min(100, (used / limit) * 100);
}

export function UsageStat({
  label,
  value,
  limit,
  share,
  className,
}: {
  label: string;
  value: string;
  limit: string;
  share: number;
  className?: string;
}) {
  return (
    <Stat
      className={cn("p-3", className)}
      label={label}
      value={value}
      hint={
        <span className="flex flex-col gap-2">
          <span className="tabular">{limit}</span>
          <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-surface-3">
            <span
              className={cn("block h-full rounded-full", share >= 90 ? "bg-warning" : "bg-accent")}
              style={{ width: `${String(share)}%` }}
            />
          </span>
        </span>
      }
    />
  );
}

export function PanelHeading({
  id,
  title,
  count,
  description,
  actions,
  level = 3,
}: {
  id: string;
  title: ReactNode;
  count?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  level?: 3 | 4;
}) {
  const Heading = level === 3 ? "h3" : "h4";
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
        <Heading id={id} className="flex min-w-0 flex-wrap items-center gap-2 title-card">
          {title}
          {count === undefined ? null : <span className="badge tabular">{count}</span>}
        </Heading>
        {description === undefined ? null : (
          <p className="text-xs text-text-muted text-pretty">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function SettingToggle({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface p-3 transition-colors hover:border-border-strong has-checked:border-border-strong has-checked:bg-surface-2 has-disabled:cursor-not-allowed has-disabled:opacity-70">
      <input
        type="checkbox"
        className={checkbox}
        checked={checked}
        disabled={disabled}
        aria-describedby={id}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-text">{label}</span>
        <span id={id} className="text-xs text-text-muted text-pretty">
          {help}
        </span>
      </span>
    </label>
  );
}

export const RETENTION_COPY = {
  title: (date: string) => `This project's data is deleted on ${date}`,
  body: "Its database, app users and stored files are deleted that day with the Studio project, and an app that uses them stops working. A project with a hosted app is kept with no expiry. Download everything to keep a copy.",
  download: "Download everything",
  keyNote: (date: string) =>
    `This key and the data it reaches are deleted on ${date} with the project, unless it is hosted.`,
} as const;

export function retentionDate(expiresAt: string): string {
  const at = new Date(expiresAt);
  return Number.isNaN(at.getTime())
    ? expiresAt
    : at.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export function RetentionNotice({
  projectId,
  expiresAt,
}: {
  projectId: string;
  expiresAt: string | null;
}) {
  const now = useNow(true, 3_600_000);
  if (expiresAt === null) return null;
  const soon = new Date(expiresAt).getTime() - now < 14 * 86_400_000;
  return (
    <StudioNotice
      role="status"
      tone={soon ? "warning" : "neutral"}
      compact
      title={RETENTION_COPY.title(retentionDate(expiresAt))}
      action={
        <a href={projectExportPath(projectId)} className="btn btn-secondary btn-sm" download>
          {RETENTION_COPY.download}
        </a>
      }
    >
      {RETENTION_COPY.body}
    </StudioNotice>
  );
}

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
      className="flex max-w-full min-w-0 animate-fade-in flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2"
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
  return (
    <section aria-labelledby="database-usage" className="flex min-w-0 flex-col gap-3">
      <h3 id="database-usage" className="title-card">
        Usage
      </h3>
      <div className="grid min-w-0 grid-cols-2 gap-2 @md:grid-cols-3">
        <UsageStat
          label="Tables"
          value={usage.tables.toLocaleString("en-GB")}
          limit={`of ${usage.limits.tables.toLocaleString("en-GB")}`}
          share={usageShare(usage.tables, usage.limits.tables)}
        />
        <UsageStat
          label="Rows"
          value={usage.rows.toLocaleString("en-GB")}
          limit={`of ${usage.limits.rows.toLocaleString("en-GB")}`}
          share={usageShare(usage.rows, usage.limits.rows)}
        />
        <UsageStat
          className="col-span-2 @md:col-span-1"
          label="Storage"
          value={formatBytes(usage.bytes)}
          limit={`of ${formatBytes(usage.limits.bytes)}`}
          share={usageShare(usage.bytes, usage.limits.bytes)}
        />
      </div>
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
      className="flex min-w-0 flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(name.trim());
      }}
    >
      <label htmlFor={`${id}-name`} className="field-label">
        {label}
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={`${id}-name`}
          className="field w-auto min-w-40 flex-1 font-mono"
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
        <span className="flex shrink-0 gap-2">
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
      <div role="status" aria-busy="true" className="@container flex min-w-0 flex-col gap-6">
        <span className="sr-only">{DATABASE_COPY.loading}</span>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-16" />
          <span className="grid grid-cols-2 gap-2 @md:grid-cols-3">
            {[0, 1, 2].map((tile) => (
              <span
                key={tile}
                className={cn(
                  "card flex flex-col gap-2 p-3",
                  tile === 2 ? "col-span-2 @md:col-span-1" : "",
                )}
              >
                <span className="skeleton h-3 w-14" />
                <span className="skeleton h-6 w-20" />
                <span className="skeleton h-1 w-full rounded-full" />
              </span>
            ))}
          </span>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <span className="skeleton h-4 w-28" />
          <span className="grid gap-2 @md:grid-cols-2">
            {[0, 1].map((tile) => (
              <span key={tile} className="card flex flex-col gap-2 p-3">
                <span className="skeleton h-4 w-24" />
                <span className="skeleton h-3 w-36 max-w-full" />
              </span>
            ))}
          </span>
          <span className="skeleton h-9 rounded-md" />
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
    <div className="@container flex min-w-0 flex-col gap-6">
      <RetentionNotice projectId={projectId} expiresAt={overview.expiresAt} />
      <UsageSummary usage={overview.usage} />
      {state.refreshError === null ? null : (
        <RequestError error={state.refreshError} title="The latest figures could not be loaded" />
      )}
      <section aria-labelledby="database-tables" className="flex min-w-0 flex-col gap-3">
        <PanelHeading
          id="database-tables"
          title="Tables"
          count={`${String(overview.usage.tables)} of ${String(overview.usage.limits.tables)}`}
        />
        {overview.tables.length === 0 ? (
          <EmptyState title={DATABASE_COPY.noTables} className={panelEmpty} />
        ) : (
          <ul className="stagger grid min-w-0 gap-2 @md:grid-cols-2">
            {overview.tables.map((table) => {
              const active = table.id === current?.id;
              return (
                <li key={table.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelected(table.name);
                    }}
                    className={tileButton}
                  >
                    <span className="max-w-full min-w-0 font-mono text-sm break-all text-text">
                      {table.name}
                    </span>
                    {table.publicRead || table.ownedRows ? (
                      <span className="flex flex-wrap gap-1">
                        {table.publicRead ? (
                          <span className="badge badge-accent">public read</span>
                        ) : null}
                        {table.ownedRows ? <span className="badge">owned rows</span> : null}
                      </span>
                    ) : null}
                    <span className="text-xs text-text-subtle tabular">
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
          tables={overview.tables}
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
      <SchemaView tables={overview.tables} />
      <QueryRunner client={client} projectId={projectId} tables={overview.tables} />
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
  tables,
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
  tables: readonly DataTableView[];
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
  const [confirmingPublic, setConfirmingPublic] = useState(false);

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

  const changeSetting = (
    change: { publicRead: boolean } | { publicInsert: boolean } | { ownedRows: boolean },
  ) => {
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
    <section aria-labelledby={`${id}-title`} className="card flex min-w-0 animate-fade-in flex-col">
      <header className="flex min-w-0 flex-col gap-3 p-3 @sm:p-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
            <h3
              id={`${id}-title`}
              className="min-w-0 font-mono text-base font-medium break-all text-text"
            >
              {table.name}
            </h3>
            <span className="text-xs text-text-subtle tabular">
              {table.rows.toLocaleString("en-GB")} rows · {formatBytes(table.bytes)}
            </span>
          </div>
          {renaming ? null : (
            <div className="flex max-w-full flex-wrap items-center gap-2">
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
        ) : null}
        <div className="grid min-w-0 gap-2 @md:grid-cols-2">
          <SettingToggle
            label="Public read"
            help={DATABASE_COPY.publicRead}
            checked={table.publicRead || confirmingPublic}
            disabled={busy || confirmingPublic}
            onChange={(publicRead) => {
              if (publicRead) setConfirmingPublic(true);
              else changeSetting({ publicRead });
            }}
          />
          <SettingToggle
            label={DATABASE_COPY.publicInsertLabel}
            help={DATABASE_COPY.publicInsert}
            checked={table.publicInsert}
            disabled={busy}
            onChange={(publicInsert) => {
              changeSetting({ publicInsert });
            }}
          />
          <SettingToggle
            label={DATABASE_COPY.ownedRowsLabel}
            help={DATABASE_COPY.ownedRows}
            checked={table.ownedRows}
            disabled={busy}
            onChange={(ownedRows) => {
              changeSetting({ ownedRows });
            }}
          />
        </div>
        {confirmingPublic ? (
          <div
            role="group"
            aria-label="Confirm public read"
            className="flex min-w-0 animate-fade-in flex-col gap-2.5 rounded-lg border border-warning/30 bg-warning-soft p-3"
          >
            <p className="text-sm text-text text-pretty">
              {table.ownedRows
                ? DATABASE_COPY.confirmPublicOwned(table.name)
                : DATABASE_COPY.confirmPublic(table.name)}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => {
                  setConfirmingPublic(false);
                  changeSetting({ publicRead: true });
                }}
              >
                Make public
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                autoFocus
                onClick={() => {
                  setConfirmingPublic(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
        {error === null ? null : <RequestError error={error.error} title={error.title} />}
      </header>
      <div className={detailSection}>
        <ColumnsEditor
          client={client}
          projectId={projectId}
          table={table}
          tableNames={tableNames}
          columnLimit={columnLimit}
          onChanged={onChanged}
        />
      </div>
      <div className={detailSection}>
        <RowsGrid
          client={client}
          projectId={projectId}
          table={table}
          tables={tables}
          reloadToken={rowsToken}
          onChanged={onChanged}
        />
      </div>
      <div className={detailSection}>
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
      </div>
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
      <PanelHeading
        id={`${id}-columns`}
        level={4}
        title="Columns"
        count={`${String(table.columns.length)} of ${String(columnLimit)}`}
        actions={
          editing?.mode === "add" || full ? undefined : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => {
                setError(null);
                setEditing({ mode: "add" });
              }}
            >
              Add a column
            </button>
          )
        }
      />
      {table.columns.length === 0 ? (
        <EmptyState title={DATABASE_COPY.noColumns} className={panelEmpty} />
      ) : (
        <ul className={cn(listBox, "stagger")}>
          {table.columns.map((column) => (
            <li key={column.name} className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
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
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2">
                  <span className="mr-1 min-w-0 font-mono text-sm break-all text-text">
                    {column.name}
                  </span>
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
        <div className="card-muted animate-fade-in p-3">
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
      ) : null}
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
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="field-label">
            Name
          </label>
          <input
            id={`${id}-name`}
            className="field font-mono"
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
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-text">
        <label className="flex cursor-pointer items-center gap-2">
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
        <label className="flex cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed has-disabled:text-text-subtle">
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
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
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
  reference,
  onChange,
}: {
  column: DataColumn;
  value: string;
  disabled: boolean;
  reference: { client: DataClient; projectId: string; target: DataTableView | undefined };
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
        <ReferenceInput
          client={reference.client}
          projectId={reference.projectId}
          column={column}
          target={reference.target}
          value={value}
          label={label}
          disabled={disabled}
          onChange={onChange}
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
      className="grid min-w-0 grid-cols-2 items-end gap-2 rounded-lg bg-surface-2 p-2.5 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto]"
      aria-label="Filter rows"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-column`} className="field-label text-xs text-text-muted">
          Column
        </label>
        <select
          id={`${id}-column`}
          className="field h-8 px-2 text-xs"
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
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-op`} className="field-label text-xs text-text-muted">
          Condition
        </label>
        <select
          id={`${id}-op`}
          className="field h-8 px-2 text-xs"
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
      <div className="col-span-2 flex min-w-0 flex-col gap-1 @lg:col-span-1">
        <label htmlFor={`${id}-value`} className="field-label text-xs text-text-muted">
          Value
        </label>
        {currentOp === "is" ? (
          <select
            id={`${id}-value`}
            className="field h-8 px-2 text-xs"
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
            className="field h-8 px-2 text-xs"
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
            className={cn("field h-8 px-2 text-xs", target.type === "reference" ? "font-mono" : "")}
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
      <div className="col-span-2 flex gap-2 @lg:col-span-1">
        <button type="submit" className="btn btn-secondary btn-sm">
          Filter
        </button>
        {active === null ? null : (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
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
        <p id={`${id}-problem`} role="alert" className="col-span-full text-xs text-danger">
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
  tables,
  reloadToken,
  onChanged,
}: {
  client: DataClient;
  projectId: string;
  table: DataTableView;
  tables: readonly DataTableView[];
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
  const labels = useReferenceLabels(client, projectId, columns, tables, reloadToken + refresh);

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
              "-mx-1 inline-flex h-6 items-center gap-1 rounded-xs px-1 transition-colors hover:bg-surface-3 hover:text-text",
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
            reference={{
              client,
              projectId,
              target: tables.find((entry) => entry.name === column.references),
            }}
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
      <PanelHeading
        id={`${id}-rows`}
        level={4}
        title="Rows"
        {...(page === null ? {} : { count: total.toLocaleString("en-GB") })}
        actions={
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
        }
      />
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
      <div className="table-wrap min-w-0 shadow-none">
        <table className="table-ui min-w-max [&_td]:px-3 [&_td]:py-2 [&_thead_th]:h-9 [&_thead_th]:px-3">
          <caption className="sr-only">
            Rows of {tableName}, sorted by {sort.column} {sort.desc ? "descending" : "ascending"}
          </caption>
          <thead>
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
                  <span className="sticky left-0 block py-4">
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
                  </span>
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
                    const raw = row[column.name];
                    const linked =
                      column.type === "reference" && typeof raw === "string"
                        ? labels.get(column.references ?? "")?.get(raw)
                        : undefined;
                    const shown = linked ?? displayCell(column, raw);
                    return (
                      <td
                        key={column.name}
                        className={cn(
                          "max-w-64",
                          column.type === "number" || column.type === "integer"
                            ? "text-right tabular"
                            : "",
                          column.type === "json" ||
                            (column.type === "reference" && linked === undefined)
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
                          <span
                            className="block truncate"
                            title={
                              linked === undefined
                                ? shown
                                : `${shown} (${displayCell(column, raw)})`
                            }
                          >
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
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p aria-live="polite" className="min-w-0 text-xs text-text-muted tabular">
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
      <PanelHeading
        id={`${id}-csv`}
        level={4}
        title="CSV"
        description={
          <>
            {table.columns.length === 0
              ? "This table is empty, so the CSV header becomes its columns."
              : DATABASE_COPY.importIntro}{" "}
            At most {importLimit.toLocaleString("en-GB")} rows per file.
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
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
  usedByBuilds,
  onRevoke,
}: {
  dataKey: DataKeyView;
  now: number;
  busy: boolean;
  usedByBuilds: boolean;
  onRevoke: (keyId: string) => void;
}) {
  const revoked = dataKey.revokedAt !== null;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "min-w-0 text-sm font-medium break-words",
              revoked ? "text-text-subtle" : "text-text",
            )}
          >
            {dataKey.name}
          </span>
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text-subtle">
            {dataKey.prefix}…
          </code>
          {revoked ? (
            <span className="badge badge-danger">revoked</span>
          ) : (
            <span className="badge badge-success">live</span>
          )}
          {usedByBuilds && !revoked ? <span className="badge">used by builds</span> : null}
          {dataKey.access === "read" ? <span className="badge">read only</span> : null}
        </div>
        {dataKey.tables === null ? null : (
          <p className="text-xs text-text-muted">
            Tables:{" "}
            <span className="font-mono break-all text-text">{dataKey.tables.join(", ")}</span>
          </p>
        )}
        <p className="text-xs text-text-subtle">
          Created {shortDate(dataKey.createdAt)} ·{" "}
          {dataKey.lastUsedAt === null
            ? "never used"
            : `last used ${relativeTime(dataKey.lastUsedAt, now)}`}
          {dataKey.revokedAt === null ? "" : ` · revoked ${shortDate(dataKey.revokedAt)}`}
        </p>
      </div>
      {revoked ? null : (
        <span className="ml-auto max-w-full">
          <ConfirmAction
            label="Revoke"
            prompt={
              usedByBuilds
                ? "Revoke this key? Apps using it lose access at once, and builds and deploys stop receiving it."
                : "Revoke this key? Apps using it lose access at once."
            }
            confirmLabel="Revoke key"
            busy={busy}
            onConfirm={() => {
              onRevoke(dataKey.id);
            }}
          />
        </span>
      )}
    </li>
  );
}

export function serverSample(dataUrl: string, table: string): string {
  return [
    `const response = await fetch(\`\${process.env.DELEGATE_DATA_URL}/${table}?limit=20\`, {`,
    "  headers: { Authorization: `Bearer ${process.env.DELEGATE_DATA_KEY}` },",
    "});",
    `// DELEGATE_DATA_URL is ${dataUrl}`,
    "const { rows } = await response.json();",
  ].join("\n");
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
  const [access, setAccess] = useState<DataKeyAccess>("read_write");
  const [limited, setLimited] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [created, setCreated] = useState<KeyCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; error: DataClientError } | null>(null);
  const [buildsCleared, setBuildsCleared] = useState(false);
  const live = overview.keys.filter((key) => key.revokedAt === null).length;
  const full = live >= overview.limits.keys;
  const saving = saveForBuilds && overview.encryption;

  const create = () => {
    const trimmed = name.trim();
    if (trimmed === "") return;
    const tables = limited
      ? overview.tables.map((t) => t.name).filter((t) => chosen.includes(t))
      : null;
    if (tables !== null && tables.length === 0) {
      setError({
        title: "The key was not created",
        error: localError("Choose at least one table, or let the key reach all tables."),
      });
      return;
    }
    setBusy(true);
    setError(null);
    setCreated(null);
    void client
      .createKey(projectId, { name: trimmed, saveForBuilds: saving, access, tables })
      .then((result) => {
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
      setBuildsCleared(result.data.removedFromBuilds);
      onChanged();
    });
  };

  return (
    <section
      aria-labelledby={`${id}-api`}
      className="flex min-w-0 flex-col gap-4 border-t border-border pt-6"
    >
      <PanelHeading
        id={`${id}-api`}
        title="Data API"
        count={`${String(live)} of ${String(overview.limits.keys)} live keys`}
        description={DATABASE_COPY.dataApi}
      />
      <details className="group min-w-0">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-text-muted transition-colors hover:text-text [&::-webkit-details-marker]:hidden">
          <ChevronRight
            className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
          Call it from your server
        </summary>
        <pre className={cn(codeBlock, "mt-2 animate-fade-in whitespace-pre")}>
          {serverSample(overview.dataUrl, overview.tables[0]?.name ?? "orders")}
        </pre>
      </details>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="field-label">Data URL</span>
        <div className="flex min-w-0 flex-col gap-2 @sm:flex-row @sm:items-start">
          <code className={cn(codeBlock, "@sm:flex-1")}>{overview.dataUrl}</code>
          <CopyButton text={overview.dataUrl} label="Copy URL" />
        </div>
      </div>
      {overview.keys.length === 0 ? (
        <EmptyState title="No keys yet. Name one below to create it." className={panelEmpty} />
      ) : (
        <ul aria-label="Data API keys" className={cn(listBox, "card stagger")}>
          {overview.keys.map((key) => (
            <KeyRow
              key={key.id}
              dataKey={key}
              now={now}
              busy={busy}
              usedByBuilds={key.prefix === overview.buildsKeyPrefix}
              onRevoke={revoke}
            />
          ))}
        </ul>
      )}
      {buildsCleared || (live > 0 && overview.buildsKeyPrefix === null && overview.encryption) ? (
        <p role="status" className="text-xs text-text-muted text-pretty">
          {DATABASE_COPY.noBuildsKey}
        </p>
      ) : null}
      {created === null ? null : (
        <div className="flex min-w-0 animate-fade-in flex-col gap-2.5 rounded-lg border border-warning/30 bg-warning-soft p-3 @sm:p-4">
          <p role="status" className="flex items-center gap-2 text-sm font-medium text-text">
            <KeyRound className="size-4 shrink-0 text-warning" aria-hidden="true" />
            Copy {created.key.name} now
          </p>
          <p className="text-xs text-text-muted text-pretty">{DATABASE_COPY.keyOnce}</p>
          <div className="flex min-w-0 flex-col gap-2 @sm:flex-row @sm:items-start">
            <code className={cn(codeBlock, "bg-surface @sm:flex-1")}>{created.secret}</code>
            <CopyButton text={created.secret} label="Copy key" />
          </div>
          <p className="min-w-0 text-xs text-text-muted">
            Data URL: <code className="font-mono break-all text-text">{created.dataUrl}</code>
          </p>
          {overview.expiresAt === null ? null : (
            <p className="text-xs text-text-muted text-pretty">
              {RETENTION_COPY.keyNote(retentionDate(overview.expiresAt))}
            </p>
          )}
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
          className="card-muted flex min-w-0 flex-col gap-1.5 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <label htmlFor={`${id}-key-name`} className="field-label">
            New key name
          </label>
          <div className="flex min-w-0 flex-wrap gap-2">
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
          <label className="mt-1.5 flex cursor-pointer items-start gap-2 text-sm text-text has-disabled:cursor-not-allowed">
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
          <fieldset className="mt-2 flex min-w-0 flex-col gap-1.5">
            <legend className="field-label">Access</legend>
            {(["read_write", "read"] as const).map((option) => (
              <label
                key={option}
                className="flex cursor-pointer items-start gap-2 text-sm text-text"
              >
                <input
                  type="radio"
                  name={`${id}-access`}
                  className={checkbox}
                  checked={access === option}
                  onChange={() => {
                    setAccess(option);
                  }}
                />
                {option === "read" ? DATABASE_COPY.readOnly : DATABASE_COPY.readWrite}
              </label>
            ))}
          </fieldset>
          <fieldset className="mt-2 flex min-w-0 flex-col gap-1.5">
            <legend className="field-label">Reach</legend>
            {([false, true] as const).map((option) => (
              <label
                key={String(option)}
                className="flex cursor-pointer items-start gap-2 text-sm text-text has-disabled:cursor-not-allowed has-disabled:opacity-70"
              >
                <input
                  type="radio"
                  name={`${id}-reach`}
                  className={checkbox}
                  checked={limited === option}
                  disabled={option && overview.tables.length === 0}
                  onChange={() => {
                    setLimited(option);
                  }}
                />
                {option ? DATABASE_COPY.someTables : DATABASE_COPY.allTables}
              </label>
            ))}
            {limited ? (
              <div className="flex min-w-0 animate-fade-in flex-wrap gap-x-4 gap-y-1.5 pl-6">
                {overview.tables.map((table) => (
                  <label
                    key={table.id}
                    className="flex cursor-pointer items-center gap-2 font-mono text-xs text-text"
                  >
                    <input
                      type="checkbox"
                      className={checkbox}
                      checked={chosen.includes(table.name)}
                      onChange={(event) => {
                        const on = event.target.checked;
                        setChosen((current) =>
                          on
                            ? [...current, table.name]
                            : current.filter((entry) => entry !== table.name),
                        );
                      }}
                    />
                    {table.name}
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>
        </form>
      )}
      {error === null ? null : <RequestError error={error.error} title={error.title} />}
    </section>
  );
}
