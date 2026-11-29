"use client";

import {
  DATA_QUERY_LIMITS,
  type DataColumn,
  type DataQueryResult,
  type DataTableView,
  type DataValue,
} from "@delegate/studio";
import { ArrowRight } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import type { DataClient, DataClientError } from "@/lib/studio/data-client";
import { cn } from "@/lib/utils";

export const EXPLORE_COPY = {
  schemaTitle: "Schema",
  schemaHelp: "Every table, its columns and the tables its reference columns point to.",
  queryTitle: "Query",
  queryHelp: `Read-only SQL over this project's own tables. One SELECT or WITH query, up to ${String(DATA_QUERY_LIMITS.rows)} rows and ${String(DATA_QUERY_LIMITS.timeoutMs / 1000)} seconds; Delegate's own tables and functions that change anything are out of reach.`,
  run: "Run query",
  running: "Running…",
  noRows: "The query returned no rows.",
  truncated: `Showing the first ${String(DATA_QUERY_LIMITS.rows)} rows.`,
  pick: (table: string) => `Type to find a ${table} row`,
  noMatch: "No row matches.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function labelColumn(table: Pick<DataTableView, "columns"> | undefined): string | null {
  return table?.columns.find((column) => column.type === "text")?.name ?? null;
}

export function rowLabel(
  row: { id: string } & Record<string, DataValue>,
  column: string | null,
): string {
  const value = column === null ? null : row[column];
  return typeof value === "string" && value.trim() !== "" ? value : row.id.slice(0, 8);
}

export function useReferenceLabels(
  client: DataClient,
  projectId: string,
  columns: readonly DataColumn[],
  tables: readonly DataTableView[],
  refreshKey: number,
): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const targets = useMemo(
    () =>
      [
        ...new Set(
          columns
            .filter((column) => column.type === "reference" && column.references !== undefined)
            .map((column) => column.references ?? ""),
        ),
      ].filter((name) => tables.some((table) => table.name === name)),
    [columns, tables],
  );
  const [labels, setLabels] = useState<ReadonlyMap<string, ReadonlyMap<string, string>>>(new Map());
  useEffect(() => {
    let active = true;
    void Promise.all(
      targets.map(async (name) => {
        const target = tables.find((table) => table.name === name);
        const result = await client.listRows(projectId, name, {
          limit: 200,
          offset: 0,
          sort: { column: "created_at", desc: true },
          filters: [],
        });
        const column = labelColumn(target);
        return [
          name,
          new Map(result.ok ? result.data.rows.map((row) => [row.id, rowLabel(row, column)]) : []),
        ] as const;
      }),
    ).then((entries) => {
      if (active) setLabels(new Map(entries));
    });
    return () => {
      active = false;
    };
  }, [client, projectId, refreshKey, tables, targets]);
  return labels;
}

export function ReferenceInput({
  client,
  projectId,
  column,
  target,
  value,
  label,
  disabled,
  onChange,
}: {
  client: DataClient;
  projectId: string;
  column: DataColumn;
  target: DataTableView | undefined;
  value: string;
  label: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [options, setOptions] = useState<readonly { id: string; label: string }[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [failed, setFailed] = useState<DataClientError | null>(null);
  const name = column.references ?? "";
  const shown = UUID.test(value.trim()) ? value.trim().toLowerCase() : "";
  const search = shown === "" ? value.trim() : "";
  useEffect(() => {
    if (target === undefined) return;
    let active = true;
    const textColumn = labelColumn(target);
    void client
      .listRows(projectId, target.name, {
        limit: 20,
        offset: 0,
        sort: { column: textColumn ?? "created_at", desc: textColumn === null },
        filters:
          shown !== ""
            ? [{ column: "id", op: "eq", value: shown }]
            : textColumn !== null && search !== ""
              ? [{ column: textColumn, op: "like", value: search }]
              : [],
      })
      .then((result) => {
        if (!active) return;
        if (!result.ok) {
          setFailed(result.error);
          return;
        }
        setFailed(null);
        const found = result.data.rows.map((row) => ({
          id: row.id,
          label: rowLabel(row, textColumn),
        }));
        setOptions(found);
        setChosen(found.find((option) => option.id === shown)?.label ?? null);
      });
    return () => {
      active = false;
    };
  }, [client, projectId, search, shown, target]);
  return (
    <span className="flex min-w-68 flex-col gap-0.5">
      <input
        type="text"
        aria-label={label}
        aria-describedby={`${id}-hint`}
        list={`${id}-rows`}
        className="field h-7 min-w-68 rounded-sm px-2 font-mono text-xs"
        placeholder={EXPLORE_COPY.pick(name)}
        spellCheck={false}
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <datalist id={`${id}-rows`}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </datalist>
      <span id={`${id}-hint`} className="min-w-0 truncate text-2xs text-text-subtle">
        {failed !== null
          ? failed.message
          : shown !== ""
            ? chosen === null
              ? `No ${name} row has this id.`
              : `${name}: ${chosen}`
            : search !== "" && options.length === 0
              ? EXPLORE_COPY.noMatch
              : `Points to ${name}`}
      </span>
    </span>
  );
}

export function SchemaView({ tables }: { tables: readonly DataTableView[] }) {
  const id = useId();
  if (tables.length === 0) return null;
  return (
    <section aria-labelledby={`${id}-schema`} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-schema`} className="title-card">
          {EXPLORE_COPY.schemaTitle}
        </h3>
        <p className="text-xs text-text-muted text-pretty">{EXPLORE_COPY.schemaHelp}</p>
      </div>
      <ul className="grid min-w-0 gap-2 @md:grid-cols-2">
        {tables.map((table) => (
          <li key={table.id} className="card-muted flex min-w-0 flex-col gap-1.5 p-3">
            <span className="font-mono text-sm break-all text-text">{table.name}</span>
            <ul className="flex min-w-0 flex-col gap-0.5 text-xs">
              {table.columns.length === 0 ? (
                <li className="text-text-subtle">No columns yet</li>
              ) : (
                table.columns.map((column) => (
                  <li key={column.name} className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                    <span className="font-mono text-text">{column.name}</span>
                    <span className="text-text-subtle">
                      {column.type}
                      {column.required ? ", required" : ""}
                      {column.unique ? ", unique" : ""}
                    </span>
                    {column.type === "reference" ? (
                      <span className="inline-flex items-center gap-1 text-text-muted">
                        <ArrowRight className="size-3" aria-label="points to" />
                        <span className="font-mono">{column.references}</span>
                      </span>
                    ) : null}
                  </li>
                ))
              )}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function resultCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  return JSON.stringify(value);
}

export function QueryRunner({
  client,
  projectId,
  tables,
}: {
  client: DataClient;
  projectId: string;
  tables: readonly DataTableView[];
}) {
  const id = useId();
  const first = tables[0]?.name ?? "orders";
  const [sql, setSql] = useState(`select * from ${first} order by created_at desc limit 20`);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DataQueryResult | null>(null);
  const [error, setError] = useState<DataClientError | null>(null);
  if (tables.length === 0) return null;
  const run = () => {
    if (sql.trim() === "" || busy) return;
    setBusy(true);
    setError(null);
    void client.runQuery(projectId, sql).then((reply) => {
      setBusy(false);
      if (reply.ok) setResult(reply.data);
      else {
        setResult(null);
        setError(reply.error);
      }
    });
  };
  return (
    <section aria-labelledby={`${id}-query`} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-query`} className="title-card">
          {EXPLORE_COPY.queryTitle}
        </h3>
        <p className="text-xs text-text-muted text-pretty">{EXPLORE_COPY.queryHelp}</p>
      </div>
      <form
        className="flex min-w-0 flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <label htmlFor={`${id}-sql`} className="sr-only">
          SQL query
        </label>
        <textarea
          id={`${id}-sql`}
          className="field field-area min-h-24 font-mono text-xs"
          spellCheck={false}
          value={sql}
          maxLength={DATA_QUERY_LIMITS.chars}
          onChange={(event) => {
            setSql(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              run();
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className="btn btn-secondary btn-sm"
            disabled={busy || sql.trim() === ""}
          >
            {busy ? EXPLORE_COPY.running : EXPLORE_COPY.run}
          </button>
          {result === null ? null : (
            <span role="status" className="text-xs text-text-muted tabular @sm:ml-auto">
              {result.rows.length.toLocaleString("en-GB")}{" "}
              {result.rows.length === 1 ? "row" : "rows"} in {result.durationMs} ms
            </span>
          )}
        </div>
      </form>
      {error === null ? null : (
        <div
          role="alert"
          className="flex min-w-0 animate-fade-in flex-col gap-1 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2"
        >
          <span className="text-sm font-medium text-text">
            {error.code === "query_timeout" ? "The query took too long" : "The query did not run"}
          </span>
          <span className="font-mono text-xs break-words text-text-muted">{error.message}</span>
        </div>
      )}
      {result === null ? null : result.rows.length === 0 ? (
        <p className="card-muted px-3 py-3 text-xs text-text-muted">{EXPLORE_COPY.noRows}</p>
      ) : (
        <div className="flex min-w-0 animate-fade-in flex-col gap-1.5">
          <div className="table-wrap max-h-96">
            <table className="table-ui">
              <thead>
                <tr>
                  {result.columns.map((name, index) => (
                    <th key={`${name}-${String(index)}`} scope="col" className="font-mono">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((value, index) => {
                      const text = resultCell(value);
                      return (
                        <td
                          key={index}
                          className={cn(
                            "max-w-64 text-xs",
                            typeof value === "number" ? "text-right tabular" : "",
                          )}
                        >
                          {text === "" ? (
                            <span className="text-text-subtle">null</span>
                          ) : (
                            <span className="block truncate" title={text}>
                              {text}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.truncated ? (
            <p className="text-xs text-text-subtle">{EXPLORE_COPY.truncated}</p>
          ) : null}
        </div>
      )}
    </section>
  );
}
