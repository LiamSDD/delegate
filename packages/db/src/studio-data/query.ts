import {
  checkReadOnlySql,
  DATA_QUERY_LIMITS,
  DataColumnsSchema,
  type DataColumn,
  type DataQueryResult,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database } from "../client";

export const DATA_QUERY_ROLE = "delegate_data_query" as const;

export type ProjectQueryOutcome =
  | { ok: true; result: DataQueryResult }
  | { ok: false; reason: "invalid" | "not_found" | "timeout" | "failed"; message: string };

const SnapshotRow = z.object({
  name: z.string(),
  columns: z.unknown(),
  rows: z.union([z.string(), z.array(z.unknown())]),
});

const ResultSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())),
  fields: z.array(z.object({ name: z.string() })).optional(),
});

class QueryFinished extends Error {
  override readonly name = "QueryFinished";
  constructor(readonly result: z.infer<typeof ResultSchema>) {
    super("query finished");
  }
}

function recordType(column: DataColumn): string {
  switch (column.type) {
    case "text":
      return "text";
    case "number":
      return "numeric";
    case "integer":
      return "bigint";
    case "boolean":
      return "boolean";
    case "datetime":
      return "timestamptz";
    case "json":
      return "jsonb";
    case "reference":
      return "uuid";
  }
}

function tableExpression(
  name: string,
  columns: readonly DataColumn[],
  rowsJson: string,
  index: number,
): SQL {
  const definitions = [
    sql`${sql.identifier("id")} uuid`,
    ...columns.map((column) => sql`${sql.identifier(column.name)} ${sql.raw(recordType(column))}`),
    sql`${sql.identifier("owner_id")} uuid`,
    sql`${sql.identifier("created_at")} timestamptz`,
    sql`${sql.identifier("updated_at")} timestamptz`,
  ];
  return sql`${sql.identifier(name)} as (select * from jsonb_to_recordset(${rowsJson}::jsonb) as ${sql.identifier(`r${String(index)}`)}(${sql.join(definitions, sql`, `)}))`;
}

function cell(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string" && value.length > DATA_QUERY_LIMITS.cellChars)
    return `${value.slice(0, DATA_QUERY_LIMITS.cellChars)}…`;
  if (value !== null && typeof value === "object") {
    const text = JSON.stringify(value);
    return text.length > DATA_QUERY_LIMITS.cellChars
      ? `${text.slice(0, DATA_QUERY_LIMITS.cellChars)}…`
      : value;
  }
  return value;
}

function databaseMessage(error: unknown): string {
  let current: unknown = error;
  let message = "";
  while (current instanceof Error) {
    if (!current.message.startsWith("Failed query")) message = current.message;
    current = current.cause;
  }
  return (message.split("\n")[0] ?? "").slice(0, 300);
}

export async function runProjectQuery(
  db: Database,
  tenant: { userId: string },
  projectId: string,
  source: string,
): Promise<ProjectQueryOutcome> {
  if (!z.uuid().safeParse(projectId).success)
    return { ok: false, reason: "not_found", message: "There is no such project." };
  const tables = await withTenant(db, tenant.userId, async (tx) => {
    const result = await tx.execute(
      sql`select name, columns from studio_data_tables where project_id = ${projectId} order by name`,
    );
    return z
      .object({ rows: z.array(z.object({ name: z.string(), columns: z.unknown() })) })
      .parse(result).rows;
  });
  const checked = checkReadOnlySql(
    source,
    tables.map((table) => table.name),
  );
  if (!checked.ok) return { ok: false, reason: "invalid", message: checked.message };
  const snapshots = await withTenant(db, tenant.userId, async (tx) => {
    const result = await tx.execute(
      sql`select t.name, t.columns,
                 coalesce((select jsonb_agg(r.data || jsonb_build_object(
                    'id', r.id, 'owner_id', r.owner_id, 'created_at', r.created_at, 'updated_at', r.updated_at))
                  from studio_data_rows r where r.table_id = t.id), '[]'::jsonb)::text as rows
          from studio_data_tables t
          where t.project_id = ${projectId} and t.name in (${sql.join(
            checked.tables.map((name) => sql`${name}`),
            sql`, `,
          )})
          order by t.name`,
    );
    return z.object({ rows: z.array(SnapshotRow) }).parse(result).rows;
  });
  const expressions = snapshots.map((snapshot, index) =>
    tableExpression(
      snapshot.name,
      DataColumnsSchema.parse(snapshot.columns),
      typeof snapshot.rows === "string" ? snapshot.rows : JSON.stringify(snapshot.rows),
      index,
    ),
  );
  const statement = sql`with ${sql.join(expressions, sql`, `)}
select * from (
${sql.raw(checked.sql)}
) as delegate_query limit ${sql.raw(String(DATA_QUERY_LIMITS.rows + 1))}`;
  const started = Date.now();
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local role ${sql.identifier(DATA_QUERY_ROLE)}`);
      await tx.execute(sql`set local search_path = pg_catalog`);
      await tx.execute(
        sql`set local statement_timeout = ${sql.raw(String(DATA_QUERY_LIMITS.timeoutMs))}`,
      );
      await tx.execute(sql`set local work_mem = '8MB'`);
      await tx.execute(sql`set local transaction_read_only = on`);
      throw new QueryFinished(ResultSchema.parse(await tx.execute(statement)));
    });
  } catch (error) {
    if (error instanceof QueryFinished) {
      const raw = error.result;
      const columns = raw.fields?.map((field) => field.name) ?? Object.keys(raw.rows[0] ?? {});
      const rows = raw.rows
        .slice(0, DATA_QUERY_LIMITS.rows)
        .map((row) => columns.map((name) => cell(row[name])));
      return {
        ok: true,
        result: {
          columns,
          rows,
          truncated: raw.rows.length > DATA_QUERY_LIMITS.rows,
          durationMs: Math.max(0, Date.now() - started),
        },
      };
    }
    const message = databaseMessage(error);
    if (/statement timeout/i.test(message))
      return {
        ok: false,
        reason: "timeout",
        message: `The query ran longer than ${String(DATA_QUERY_LIMITS.timeoutMs / 1000)} seconds and was stopped.`,
      };
    return {
      ok: false,
      reason: "failed",
      message: message === "" ? "The query failed." : message,
    };
  }
  return { ok: false, reason: "failed", message: "The query returned nothing." };
}
