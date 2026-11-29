import {
  checkRow,
  DataColumnSchema,
  DataColumnsSchema,
  PROJECT_DATA_LIMITS,
  type DataColumn,
  type DataColumnInput,
  type DataFilter,
  type DataKeyAccess,
  type DataKeyView,
  type DataQuery,
  type DataRow,
  type DataTableView,
  type DataUsage,
  type DataValue,
  type IntegrationKind,
  type IntegrationView,
  type ProjectSecretView,
} from "@delegate/studio";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { withTenant, type Database, type TenantTx } from "../client";

export const PUBLIC_DATA_READER_ROLE = "delegate_public_reader" as const;

export const DATA_READER_FUNCTIONS = ["studio_data_project_open(uuid)"] as const;

export const APP_ANALYTICS_FUNCTIONS = [
  "record_studio_app_view(uuid, text, text, text, text, text, text)",
] as const;

export interface DataTenant {
  userId: string;
}

interface Executor {
  execute(statement: SQL): Promise<unknown>;
}

export type DataRefusal =
  | "not_found"
  | "invalid"
  | "table_exists"
  | "table_quota"
  | "row_quota"
  | "byte_quota"
  | "storage_full"
  | "unique"
  | "reference"
  | "referenced"
  | "column_in_use"
  | "key_limit"
  | "secret_limit";

export type DataResult<T> =
  { ok: true; value: T } | { ok: false; refusal: DataRefusal; message: string; issues?: string[] };

export class DataRefusalError extends Error {
  override readonly name = "DataRefusalError";
  constructor(
    readonly refusal: DataRefusal,
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
  }
}

function messageOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

const DATABASE_REFUSALS: readonly [RegExp, DataRefusal, string][] = [
  [
    /studio_project_services_row_quota/,
    "row_quota",
    `A project holds at most ${PROJECT_DATA_LIMITS.rows.toLocaleString("en-GB")} rows.`,
  ],
  [
    /studio_project_services_byte_quota/,
    "byte_quota",
    `A project stores at most ${String(PROJECT_DATA_LIMITS.bytes / 1_048_576)} MB of rows.`,
  ],
  [
    /studio_project_services_table_quota/,
    "table_quota",
    `A project has at most ${String(PROJECT_DATA_LIMITS.tables)} tables.`,
  ],
  [
    /project storage is full/,
    "storage_full",
    "Delegate's shared database is full right now, so nothing new can be stored.",
  ],
  [
    /studio_data_tables_project_name_unique/,
    "table_exists",
    "A table with that name already exists.",
  ],
  [/studio_project_secrets_project_name_unique/, "invalid", "That variable already exists."],
  [
    /studio_data_rows_bytes_bounded/,
    "invalid",
    `A row is at most ${String(PROJECT_DATA_LIMITS.rowBytes / 1024)} KB.`,
  ],
];

export function dataRefusalOf(
  error: unknown,
): { refusal: DataRefusal; message: string; issues: string[] } | null {
  if (error instanceof DataRefusalError)
    return { refusal: error.refusal, message: error.message, issues: error.issues };
  const message = messageOf(error);
  const hit = DATABASE_REFUSALS.find(([pattern]) => pattern.test(message));
  return hit === undefined ? null : { refusal: hit[1], message: hit[2], issues: [] };
}

async function guarded<T>(fn: () => Promise<T>): Promise<DataResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    const refusal = dataRefusalOf(error);
    if (refusal === null) throw error;
    return { ok: false, ...refusal };
  }
}

async function rows<T extends z.ZodType>(
  row: T,
  tx: Executor,
  statement: SQL,
): Promise<z.infer<T>[]> {
  const result = await tx.execute(statement);
  return z.object({ rows: z.array(row) }).parse(result).rows;
}

const iso = z.union([z.date(), z.string()]).transform((value) => new Date(value).toISOString());
const isoOrNull = z
  .union([z.date(), z.string(), z.null()])
  .transform((value) => (value === null ? null : new Date(value).toISOString()));
const count = z.union([z.number(), z.string(), z.bigint()]).transform((value) => Number(value));

const ServicesRow = z.object({
  project_id: z.uuid(),
  workspace_id: z.uuid(),
  tier: z.enum(["kit", "code"]),
  table_count: count,
  row_count: count,
  data_bytes: count,
});

const TableRow = z.object({
  id: z.uuid(),
  name: z.string(),
  columns: z.unknown(),
  public_read: z.boolean(),
  public_insert: z.boolean().default(false),
  owned_rows: z.boolean().default(false),
  row_count: count.optional(),
  bytes: count.optional(),
  created_at: iso,
  updated_at: iso,
});

export interface StoredTable {
  id: string;
  projectId: string;
  workspaceId: string;
  name: string;
  columns: DataColumn[];
  publicRead: boolean;
  publicInsert: boolean;
  ownedRows: boolean;
}

function columnsOf(raw: unknown): DataColumn[] {
  return DataColumnsSchema.parse(raw);
}

function tableView(row: z.infer<typeof TableRow>): DataTableView {
  return {
    id: row.id,
    name: row.name,
    columns: columnsOf(row.columns),
    publicRead: row.public_read,
    publicInsert: row.public_insert,
    ownedRows: row.owned_rows,
    rows: row.row_count ?? 0,
    bytes: row.bytes ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const RowRecord = z.object({
  id: z.uuid(),
  owner_id: z.uuid().nullable().default(null),
  data: z.record(z.string(), z.unknown()),
  created_at: iso,
  updated_at: iso,
});

function flatRow(row: z.infer<typeof RowRecord>): DataRow {
  return {
    ...(row.data as Record<string, DataValue>),
    id: row.id,
    owner_id: row.owner_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const key = (name: string): SQL => sql`(${name}::text)`;

function fieldExpression(column: DataColumn): SQL {
  if (column.name === "id") return sql`r.id::text`;
  if (column.name === "created_at") return sql`r.created_at`;
  if (column.name === "updated_at") return sql`r.updated_at`;
  if (column.type === "number" || column.type === "integer")
    return sql`(case when jsonb_typeof(r.data -> ${key(column.name)}) = 'number' then (r.data ->> ${key(column.name)})::numeric end)`;
  if (column.type === "boolean")
    return sql`(case when jsonb_typeof(r.data -> ${key(column.name)}) = 'boolean' then (r.data ->> ${key(column.name)})::boolean end)`;
  return sql`(r.data ->> ${key(column.name)})`;
}

const BUILTIN: ReadonlyMap<string, DataColumn> = new Map<string, DataColumn>([
  ["id", { name: "id", type: "reference", required: true, unique: true, references: "self" }],
  ["created_at", { name: "created_at", type: "datetime", required: true, unique: false }],
  ["updated_at", { name: "updated_at", type: "datetime", required: true, unique: false }],
]);

function columnFor(columns: readonly DataColumn[], name: string): DataColumn {
  const found = columns.find((column) => column.name === name) ?? BUILTIN.get(name);
  if (found === undefined) throw new DataRefusalError("invalid", `There is no column ${name}.`);
  return found;
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function filterSql(columns: readonly DataColumn[], filter: DataFilter): SQL {
  const column = columnFor(columns, filter.column);
  const builtin = BUILTIN.has(column.name);
  const expression = fieldExpression(column);
  if (filter.op === "is") {
    if (builtin) return filter.value === "null" ? sql`false` : sql`true`;
    const absent = sql`(r.data -> ${key(column.name)} is null or jsonb_typeof(r.data -> ${key(column.name)}) = 'null')`;
    return filter.value === "null" ? absent : sql`not ${absent}`;
  }
  const raw = typeof filter.value === "string" ? filter.value : JSON.stringify(filter.value);
  if (filter.op === "like") return sql`${expression} ilike ${`%${escapeLike(raw)}%`}`;
  const operator = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[filter.op];
  let value: SQL;
  if (column.type === "number" || column.type === "integer")
    value = sql`${Number(filter.value)}::numeric`;
  else if (column.type === "boolean") value = sql`${filter.value === true}::boolean`;
  else if (builtin && column.type === "datetime") value = sql`${raw}::timestamptz`;
  else value = sql`${raw}::text`;
  const compared = sql`${expression} ${sql.raw(operator)} ${value}`;
  return filter.op === "neq" ? sql`(${compared} or ${expression} is null)` : compared;
}

function whereFilters(columns: readonly DataColumn[], filters: readonly DataFilter[]): SQL {
  return filters.reduce<SQL>((acc, filter) => sql`${acc} and ${filterSql(columns, filter)}`, sql``);
}

async function readTable(
  tx: Executor,
  projectId: string,
  name: string,
): Promise<StoredTable | null> {
  const [row] = await rows(
    z.object({
      id: z.uuid(),
      project_id: z.uuid(),
      workspace_id: z.uuid().optional(),
      name: z.string(),
      columns: z.unknown(),
      public_read: z.boolean(),
      public_insert: z.boolean(),
      owned_rows: z.boolean(),
    }),
    tx,
    sql`select id, project_id, name, columns, public_read, public_insert, owned_rows from studio_data_tables
        where project_id = ${projectId} and name = ${name}`,
  );
  if (row === undefined) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    workspaceId: row.workspace_id ?? "",
    name: row.name,
    columns: columnsOf(row.columns),
    publicRead: row.public_read,
    publicInsert: row.public_insert,
    ownedRows: row.owned_rows,
  };
}

export interface RowPage {
  rows: DataRow[];
  total: number;
}

const ownedBy = (owner: string | null): SQL =>
  owner === null ? sql`` : sql`and r.owner_id = ${owner}`;
const ownerOnly = (owner: string | null): SQL =>
  owner === null ? sql`` : sql`and owner_id = ${owner}`;

async function listRowsIn(
  tx: Executor,
  table: StoredTable,
  query: DataQuery,
  owner: string | null = null,
): Promise<RowPage> {
  const where = sql`${whereFilters(table.columns, query.filters)} ${ownedBy(owner)}`;
  const sortColumn = columnFor(table.columns, query.sort.column);
  const order = sql`${fieldExpression(sortColumn)} ${query.sort.desc ? sql`desc` : sql`asc`} nulls last, r.id asc`;
  const found = await rows(
    RowRecord,
    tx,
    sql`select r.id, r.owner_id, r.data, r.created_at, r.updated_at from studio_data_rows r
        where r.table_id = ${table.id} and r.project_id = ${table.projectId} ${where}
        order by ${order} limit ${query.limit} offset ${query.offset}`,
  );
  const [total] = await rows(
    z.object({ total: count }),
    tx,
    sql`select count(*) as total from studio_data_rows r
        where r.table_id = ${table.id} and r.project_id = ${table.projectId} ${where}`,
  );
  return { rows: found.map(flatRow), total: total?.total ?? 0 };
}

async function getRowIn(
  tx: Executor,
  table: StoredTable,
  rowId: string,
  owner: string | null = null,
): Promise<DataRow | null> {
  if (!z.uuid().safeParse(rowId).success) return null;
  const [row] = await rows(
    RowRecord,
    tx,
    sql`select r.id, r.owner_id, r.data, r.created_at, r.updated_at from studio_data_rows r
        where r.id = ${rowId} and r.table_id = ${table.id} and r.project_id = ${table.projectId} ${ownedBy(owner)}`,
  );
  return row === undefined ? null : flatRow(row);
}

async function lockTable(tx: Executor, tableId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`studio_data:${tableId}`}, 0))`,
  );
}

async function checkUnique(
  tx: Executor,
  table: StoredTable,
  batch: readonly Record<string, DataValue>[],
  exceptId: string | null,
): Promise<void> {
  for (const column of table.columns) {
    if (!column.unique) continue;
    const seen = new Set<string>();
    for (const data of batch) {
      const value = data[column.name];
      if (value === undefined || value === null) continue;
      const json = JSON.stringify(value);
      if (seen.has(json))
        throw new DataRefusalError(
          "unique",
          `${column.name} must be unique; ${json.slice(0, 80)} appears twice.`,
        );
      seen.add(json);
    }
    if (seen.size === 0) continue;
    const [hit] = await rows(
      z.object({ v: z.unknown() }),
      tx,
      sql`select r.data -> ${key(column.name)} as v from studio_data_rows r
          where r.table_id = ${table.id}
            and r.data -> ${key(column.name)} in (select jsonb_array_elements(${`[${[...seen].join(",")}]`}::jsonb))
            ${exceptId === null ? sql`` : sql`and r.id <> ${exceptId}`}
          limit 1`,
    );
    if (hit !== undefined)
      throw new DataRefusalError(
        "unique",
        `${column.name} must be unique; ${JSON.stringify(hit.v).slice(0, 80)} is already used.`,
      );
  }
}

async function checkReferences(
  tx: Executor,
  table: StoredTable,
  batch: readonly Record<string, DataValue>[],
): Promise<void> {
  for (const column of table.columns) {
    if (column.type !== "reference" || column.references === undefined) continue;
    const wanted = new Set<string>();
    for (const data of batch) {
      const value = data[column.name];
      if (typeof value === "string") wanted.add(value);
    }
    if (wanted.size === 0) continue;
    const found = await rows(
      z.object({ id: z.string() }),
      tx,
      sql`select r.id::text as id from studio_data_rows r join studio_data_tables t on t.id = r.table_id
          where t.project_id = ${table.projectId} and t.name = ${column.references}
            and r.id::text in (select jsonb_array_elements_text(${JSON.stringify([...wanted])}::jsonb))`,
    );
    const present = new Set(found.map((row) => row.id));
    const missing = [...wanted].find((id) => !present.has(id));
    if (missing !== undefined)
      throw new DataRefusalError(
        "reference",
        `${column.name}: there is no ${column.references} row ${missing}.`,
      );
  }
}

async function referencingColumns(
  tx: Executor,
  projectId: string,
  tableName: string,
): Promise<{ table: StoredTable; column: DataColumn }[]> {
  const all = await rows(
    TableRow,
    tx,
    sql`select id, name, columns, public_read, public_insert, owned_rows, created_at, updated_at from studio_data_tables where project_id = ${projectId}`,
  );
  const out: { table: StoredTable; column: DataColumn }[] = [];
  for (const row of all) {
    const columns = columnsOf(row.columns);
    for (const column of columns)
      if (column.type === "reference" && column.references === tableName)
        out.push({
          table: {
            id: row.id,
            projectId,
            workspaceId: "",
            name: row.name,
            columns,
            publicRead: row.public_read,
            publicInsert: row.public_insert,
            ownedRows: row.owned_rows,
          },
          column,
        });
  }
  return out;
}

export interface DataWriteHooks {
  onChange?: (change: { table: string; op: "insert" | "update" | "delete"; row: DataRow }) => void;
}

async function insertRowsIn(
  tx: Executor,
  table: StoredTable,
  workspaceId: string,
  inputs: readonly unknown[],
  owner: string | null = null,
): Promise<DataRow[]> {
  await lockTable(tx, table.id);
  const prepared: Record<string, DataValue>[] = [];
  for (const [index, input] of inputs.entries()) {
    const checked = checkRow(table.columns, input, "insert");
    if (!checked.ok)
      throw new DataRefusalError(
        "invalid",
        inputs.length === 1 ? "The row is not valid." : `Row ${String(index + 1)} is not valid.`,
        checked.issues,
      );
    prepared.push(checked.data);
  }
  await checkUnique(tx, table, prepared, null);
  await checkReferences(tx, table, prepared);
  const created: DataRow[] = [];
  for (let start = 0; start < prepared.length; start += 500) {
    const slice = prepared.slice(start, start + 500);
    const values = sql.join(
      slice.map(
        (data) =>
          sql`(${table.id}, ${table.projectId}, ${workspaceId}, ${owner}::uuid, ${JSON.stringify(data)}::jsonb)`,
      ),
      sql`, `,
    );
    const inserted = await rows(
      RowRecord,
      tx,
      sql`insert into studio_data_rows (table_id, project_id, workspace_id, owner_id, data) values ${values}
          returning id, owner_id, data, created_at, updated_at`,
    );
    created.push(...inserted.map(flatRow));
  }
  return created;
}

async function updateRowIn(
  tx: Executor,
  table: StoredTable,
  rowId: string,
  patch: unknown,
  owner: string | null = null,
): Promise<DataRow> {
  await lockTable(tx, table.id);
  const current = await getRowIn(tx, table, rowId, owner);
  if (current === null) throw new DataRefusalError("not_found", "There is no such row.");
  const checked = checkRow(table.columns, patch, "update");
  if (!checked.ok)
    throw new DataRefusalError("invalid", "The change is not valid.", checked.issues);
  await checkUnique(tx, table, [checked.data], rowId);
  await checkReferences(tx, table, [checked.data]);
  const [row] = await rows(
    RowRecord,
    tx,
    sql`update studio_data_rows set data = data || ${JSON.stringify(checked.data)}::jsonb
        where id = ${rowId} and table_id = ${table.id} and project_id = ${table.projectId} ${ownerOnly(owner)}
        returning id, owner_id, data, created_at, updated_at`,
  );
  if (row === undefined) throw new DataRefusalError("not_found", "There is no such row.");
  return flatRow(row);
}

async function deleteRowIn(
  tx: Executor,
  table: StoredTable,
  rowId: string,
  owner: string | null = null,
): Promise<DataRow> {
  if (!z.uuid().safeParse(rowId).success)
    throw new DataRefusalError("not_found", "There is no such row.");
  for (const { table: other, column } of await referencingColumns(
    tx,
    table.projectId,
    table.name,
  )) {
    const [hit] = await rows(
      z.object({ id: z.uuid() }),
      tx,
      sql`select r.id from studio_data_rows r where r.table_id = ${other.id} and r.data ->> ${key(column.name)} = ${rowId} limit 1`,
    );
    if (hit !== undefined)
      throw new DataRefusalError(
        "referenced",
        `${other.name}.${column.name} still points to this row; change or delete those rows first.`,
      );
  }
  const [row] = await rows(
    RowRecord,
    tx,
    sql`delete from studio_data_rows where id = ${rowId} and table_id = ${table.id} and project_id = ${table.projectId} ${ownerOnly(owner)}
        returning id, owner_id, data, created_at, updated_at`,
  );
  if (row === undefined) throw new DataRefusalError("not_found", "There is no such row.");
  return flatRow(row);
}

function required<T>(value: T | null, message = "There is no such table."): T {
  if (value === null) throw new DataRefusalError("not_found", message);
  return value;
}

export interface ProjectRef {
  projectId: string;
  workspaceId: string;
  tier: "kit" | "code";
}

const KeyRow = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  access: z.enum(["read", "read_write"]).default("read_write"),
  tables: z.array(z.string()).nullable().default(null),
  created_at: iso,
  last_used_at: isoOrNull,
  revoked_at: isoOrNull,
});

const SecretRow = z.object({
  name: z.string(),
  ciphertext: z.string(),
  hint: z.string(),
  integration: z.string().nullable(),
  updated_at: iso,
});

const IntegrationRow = z.object({
  kind: z.string(),
  settings: z.record(z.string(), z.string()),
  env_names: z.array(z.string()),
  last_test_at: isoOrNull,
  last_test_ok: z.boolean().nullable(),
  last_test_detail: z.string().nullable(),
  updated_at: iso,
});

function keyView(row: z.infer<typeof KeyRow>): DataKeyView {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    access: row.access,
    tables: row.tables,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

function textArray(values: readonly string[] | null): SQL {
  return values === null
    ? sql`null::text[]`
    : sql`array[${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
      )}]::text[]`;
}

function integrationView(row: z.infer<typeof IntegrationRow>): IntegrationView {
  return {
    kind: row.kind as IntegrationKind,
    settings: row.settings,
    envNames: row.env_names,
    lastTest:
      row.last_test_at === null
        ? null
        : {
            at: row.last_test_at,
            ok: row.last_test_ok === true,
            detail: row.last_test_detail ?? "",
          },
    updatedAt: row.updated_at,
  };
}

export interface SealedSecret {
  name: string;
  ciphertext: string;
  integration: IntegrationKind | null;
}

export function createDbProjectDataStore(db: Database, tenant: DataTenant) {
  const as = <T>(fn: (tx: TenantTx) => Promise<T>) => withTenant(db, tenant.userId, fn);

  async function project(tx: Executor, projectId: string): Promise<ProjectRef | null> {
    if (!z.uuid().safeParse(projectId).success) return null;
    const [row] = await rows(
      z.object({ workspace_id: z.uuid(), tier: z.enum(["kit", "code"]) }),
      tx,
      sql`select workspace_id, 'kit' as tier from studio_projects where id = ${projectId}
          union all
          select workspace_id, 'code' as tier from studio_code_projects where id = ${projectId}`,
    );
    return row === undefined ? null : { projectId, workspaceId: row.workspace_id, tier: row.tier };
  }

  async function services(tx: Executor, projectId: string): Promise<ProjectRef> {
    const ref = required(await project(tx, projectId), "There is no such project.");
    await tx.execute(
      sql`insert into studio_project_services (project_id, workspace_id, tier, kit_project_id, code_project_id, created_by)
          values (${ref.projectId}, ${ref.workspaceId}, ${ref.tier},
                  ${ref.tier === "kit" ? ref.projectId : null}, ${ref.tier === "code" ? ref.projectId : null},
                  nullif(current_setting('app.user_id', true), '')::uuid)
          on conflict (project_id) do nothing`,
    );
    return ref;
  }

  async function table(tx: Executor, projectId: string, name: string): Promise<StoredTable> {
    const ref = required(await project(tx, projectId), "There is no such project.");
    const found = required(await readTable(tx, projectId, name));
    return { ...found, workspaceId: ref.workspaceId };
  }

  return {
    project: (projectId: string) => as((tx) => project(tx, projectId)),

    async expiresAt(projectId: string): Promise<string | null> {
      if (!z.uuid().safeParse(projectId).success) return null;
      const [row] = await as((tx) =>
        rows(
          z.object({ expires_at: isoOrNull }),
          tx,
          sql`select expires_at from studio_projects where id = ${projectId}
              union all select expires_at from studio_code_projects where id = ${projectId}`,
        ),
      );
      return row?.expires_at ?? null;
    },

    ensure: (projectId: string) => guarded(() => as((tx) => services(tx, projectId))),

    async usage(projectId: string): Promise<DataUsage | null> {
      return as(async (tx) => {
        if ((await project(tx, projectId)) === null) return null;
        const [row] = await rows(
          ServicesRow,
          tx,
          sql`select * from studio_project_services where project_id = ${projectId}`,
        );
        return {
          tables: row?.table_count ?? 0,
          rows: row?.row_count ?? 0,
          bytes: row?.data_bytes ?? 0,
          limits: {
            tables: PROJECT_DATA_LIMITS.tables,
            rows: PROJECT_DATA_LIMITS.rows,
            bytes: PROJECT_DATA_LIMITS.bytes,
          },
        };
      });
    },

    async listTables(projectId: string): Promise<DataTableView[] | null> {
      return as(async (tx) => {
        if ((await project(tx, projectId)) === null) return null;
        const found = await rows(
          TableRow,
          tx,
          sql`select id, name, columns, public_read, public_insert, owned_rows, row_count, bytes, created_at, updated_at
              from studio_data_tables where project_id = ${projectId} order by name`,
        );
        return found.map(tableView);
      });
    },

    table: (projectId: string, name: string) => as((tx) => table(tx, projectId, name)),

    createTable(
      projectId: string,
      input: { name: string; columns: readonly DataColumnInput[]; publicRead?: boolean },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const ref = await services(tx, projectId);
          const columns = DataColumnsSchema.parse(input.columns);
          for (const column of columns)
            if (
              column.type === "reference" &&
              column.references !== input.name &&
              (await readTable(tx, projectId, column.references ?? "")) === null
            )
              throw new DataRefusalError(
                "reference",
                `${column.name} points to ${String(column.references)}, which does not exist.`,
              );
          const [row] = await rows(
            TableRow,
            tx,
            sql`insert into studio_data_tables (project_id, workspace_id, name, columns, public_read)
                values (${projectId}, ${ref.workspaceId}, ${input.name}, ${JSON.stringify(columns)}::jsonb, ${input.publicRead === true})
                returning id, name, columns, public_read, public_insert, owned_rows, row_count, bytes, created_at, updated_at`,
          );
          return tableView(required(row ?? null));
        }),
      );
    },

    updateTable(
      projectId: string,
      name: string,
      change: { name?: string; publicRead?: boolean; publicInsert?: boolean; ownedRows?: boolean },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          const nextName = change.name ?? current.name;
          if (nextName !== current.name) {
            for (const { table: other, column } of await referencingColumns(
              tx,
              projectId,
              current.name,
            )) {
              const columns = other.columns.map((entry) =>
                entry.name === column.name ? { ...entry, references: nextName } : entry,
              );
              await tx.execute(
                sql`update studio_data_tables set columns = ${JSON.stringify(columns)}::jsonb, updated_at = now() where id = ${other.id}`,
              );
            }
            await tx.execute(
              sql`update studio_data_keys set tables = array_replace(tables, ${current.name}::text, ${nextName}::text)
                  where project_id = ${projectId} and ${current.name}::text = any(tables)`,
            );
          }
          const [row] = await rows(
            TableRow,
            tx,
            sql`update studio_data_tables set name = ${nextName}, public_read = ${change.publicRead ?? current.publicRead},
                  public_insert = ${change.publicInsert ?? current.publicInsert},
                  owned_rows = ${change.ownedRows ?? current.ownedRows}, updated_at = now()
                where id = ${current.id} returning id, name, columns, public_read, public_insert, owned_rows, row_count, bytes, created_at, updated_at`,
          );
          return tableView(required(row ?? null));
        }),
      );
    },

    deleteTable(projectId: string, name: string) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          const referencing = (await referencingColumns(tx, projectId, name)).filter(
            (entry) => entry.table.id !== current.id,
          );
          if (referencing.length > 0)
            throw new DataRefusalError(
              "referenced",
              `${referencing.map((entry) => `${entry.table.name}.${entry.column.name}`).join(", ")} still point to this table.`,
            );
          await tx.execute(sql`delete from studio_data_tables where id = ${current.id}`);
          return { name };
        }),
      );
    },

    addColumn(projectId: string, name: string, input: DataColumnInput) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          const column = DataColumnSchema.parse(input);
          const columns = DataColumnsSchema.parse([...current.columns, column]);
          if (
            column.type === "reference" &&
            column.references !== name &&
            (await readTable(tx, projectId, column.references ?? "")) === null
          )
            throw new DataRefusalError(
              "reference",
              `${column.name} points to ${String(column.references)}, which does not exist.`,
            );
          await lockTable(tx, current.id);
          const [filled] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_data_rows where table_id = ${current.id}`,
          );
          if ((filled?.n ?? 0) > 0 && column.required && column.default === undefined)
            throw new DataRefusalError(
              "column_in_use",
              "A required column needs a default while the table has rows.",
            );
          if ((filled?.n ?? 0) > 0)
            await tx.execute(
              sql`update studio_data_rows set data = data || jsonb_build_object(${key(column.name)}, ${JSON.stringify(column.default ?? null)}::jsonb)
                  where table_id = ${current.id}`,
            );
          await tx.execute(
            sql`update studio_data_tables set columns = ${JSON.stringify(columns)}::jsonb, updated_at = now() where id = ${current.id}`,
          );
          return columns;
        }),
      );
    },

    updateColumn(projectId: string, name: string, columnName: string, input: DataColumnInput) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          const before = current.columns.find((column) => column.name === columnName);
          if (before === undefined)
            throw new DataRefusalError("not_found", "There is no such column.");
          const next = DataColumnSchema.parse(input);
          const columns = DataColumnsSchema.parse(
            current.columns.map((column) => (column.name === columnName ? next : column)),
          );
          await lockTable(tx, current.id);
          const present = sql`(r.data -> ${key(columnName)} is not null and jsonb_typeof(r.data -> ${key(columnName)}) <> 'null')`;
          if (next.type !== before.type || next.references !== before.references) {
            const [used] = await rows(
              z.object({ n: count }),
              tx,
              sql`select count(*) as n from studio_data_rows r where r.table_id = ${current.id} and ${present}`,
            );
            if ((used?.n ?? 0) > 0)
              throw new DataRefusalError(
                "column_in_use",
                `${columnName} already holds values, so its type cannot change. Add a new column instead.`,
              );
            if (
              next.type === "reference" &&
              next.references !== name &&
              (await readTable(tx, projectId, next.references ?? "")) === null
            )
              throw new DataRefusalError(
                "reference",
                `${next.name} points to ${String(next.references)}, which does not exist.`,
              );
          }
          if (next.required && !before.required) {
            if (next.default !== undefined)
              await tx.execute(
                sql`update studio_data_rows r set data = data || jsonb_build_object(${key(columnName)}, ${JSON.stringify(next.default)}::jsonb)
                    where r.table_id = ${current.id} and not ${present}`,
              );
            const [missing] = await rows(
              z.object({ n: count }),
              tx,
              sql`select count(*) as n from studio_data_rows r where r.table_id = ${current.id} and not ${present}`,
            );
            if ((missing?.n ?? 0) > 0)
              throw new DataRefusalError(
                "column_in_use",
                `${String(missing?.n)} rows have no ${columnName}; fill them or give the column a default.`,
              );
          }
          if (next.unique && !before.unique) {
            const [dupes] = await rows(
              z.object({ n: count }),
              tx,
              sql`select count(*) as n from (select r.data -> ${key(columnName)} as v from studio_data_rows r
                  where r.table_id = ${current.id} and ${present} group by 1 having count(*) > 1) d`,
            );
            if ((dupes?.n ?? 0) > 0)
              throw new DataRefusalError(
                "unique",
                `${columnName} has repeated values, so it cannot be unique yet.`,
              );
          }
          if (next.name !== columnName)
            await tx.execute(
              sql`update studio_data_rows set data = (data - ${key(columnName)}) || jsonb_build_object(${key(next.name)}, coalesce(data -> ${key(columnName)}, 'null'::jsonb))
                  where table_id = ${current.id}`,
            );
          await tx.execute(
            sql`update studio_data_tables set columns = ${JSON.stringify(columns)}::jsonb, updated_at = now() where id = ${current.id}`,
          );
          return columns;
        }),
      );
    },

    removeColumn(projectId: string, name: string, columnName: string) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          if (!current.columns.some((column) => column.name === columnName))
            throw new DataRefusalError("not_found", "There is no such column.");
          const columns = current.columns.filter((column) => column.name !== columnName);
          await lockTable(tx, current.id);
          await tx.execute(
            sql`update studio_data_rows set data = data - ${key(columnName)} where table_id = ${current.id}`,
          );
          await tx.execute(
            sql`update studio_data_tables set columns = ${JSON.stringify(columns)}::jsonb, updated_at = now() where id = ${current.id}`,
          );
          return columns;
        }),
      );
    },

    listRows(projectId: string, name: string, query: DataQuery, owner: string | null = null) {
      return guarded(() =>
        as(async (tx) => listRowsIn(tx, await table(tx, projectId, name), query, owner)),
      );
    },

    getRow(projectId: string, name: string, rowId: string, owner: string | null = null) {
      return guarded(() =>
        as(async (tx) =>
          required(
            await getRowIn(tx, await table(tx, projectId, name), rowId, owner),
            "There is no such row.",
          ),
        ),
      );
    },

    insertRows(
      projectId: string,
      name: string,
      inputs: readonly unknown[],
      owner: string | null = null,
    ) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          return {
            table: current,
            rows: await insertRowsIn(tx, current, current.workspaceId, inputs, owner),
          };
        }),
      );
    },

    updateRow(
      projectId: string,
      name: string,
      rowId: string,
      patch: unknown,
      owner: string | null = null,
    ) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          return { table: current, row: await updateRowIn(tx, current, rowId, patch, owner) };
        }),
      );
    },

    deleteRow(projectId: string, name: string, rowId: string, owner: string | null = null) {
      return guarded(() =>
        as(async (tx) => {
          const current = await table(tx, projectId, name);
          return { table: current, row: await deleteRowIn(tx, current, rowId, owner) };
        }),
      );
    },

    async listKeys(projectId: string): Promise<DataKeyView[] | null> {
      return as(async (tx) => {
        if ((await project(tx, projectId)) === null) return null;
        const found = await rows(
          KeyRow,
          tx,
          sql`select id, name, prefix, access, tables, created_at, last_used_at, revoked_at from studio_data_keys
              where project_id = ${projectId} order by created_at desc`,
        );
        return found.map(keyView);
      });
    },

    createKey(
      projectId: string,
      input: {
        name: string;
        prefix: string;
        keyHash: string;
        access?: DataKeyAccess;
        tables?: readonly string[] | null;
      },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const ref = await services(tx, projectId);
          const [live] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_data_keys where project_id = ${projectId} and revoked_at is null`,
          );
          if ((live?.n ?? 0) >= PROJECT_DATA_LIMITS.keys)
            throw new DataRefusalError(
              "key_limit",
              `A project has at most ${String(PROJECT_DATA_LIMITS.keys)} live keys; revoke one first.`,
            );
          const [row] = await rows(
            KeyRow,
            tx,
            sql`insert into studio_data_keys (project_id, workspace_id, name, prefix, key_hash, access, tables)
                values (${projectId}, ${ref.workspaceId}, ${input.name}, ${input.prefix}, ${input.keyHash},
                        ${input.access ?? "read_write"}, ${textArray(input.tables ?? null)})
                returning id, name, prefix, access, tables, created_at, last_used_at, revoked_at`,
          );
          return keyView(required(row ?? null, "The key was not created."));
        }),
      );
    },

    revokeKey(projectId: string, keyId: string) {
      return guarded(() =>
        as(async (tx) => {
          if (!z.uuid().safeParse(keyId).success)
            throw new DataRefusalError("not_found", "There is no such key.");
          const [row] = await rows(
            z.object({ id: z.uuid() }),
            tx,
            sql`update studio_data_keys set revoked_at = coalesce(revoked_at, now())
                where id = ${keyId} and project_id = ${projectId} returning id`,
          );
          return required(row ?? null, "There is no such key.");
        }),
      );
    },

    async listSecrets(projectId: string): Promise<ProjectSecretView[] | null> {
      return as(async (tx) => {
        if ((await project(tx, projectId)) === null) return null;
        const found = await rows(
          SecretRow,
          tx,
          sql`select name, ciphertext, hint, integration, updated_at from studio_project_secrets
              where project_id = ${projectId} order by name`,
        );
        return found.map((row) => ({
          name: row.name,
          hint: row.hint,
          integration: row.integration as IntegrationKind | null,
          updatedAt: row.updated_at,
        }));
      });
    },

    async sealedSecrets(projectId: string): Promise<SealedSecret[]> {
      return as(async (tx) => {
        const found = await rows(
          SecretRow,
          tx,
          sql`select name, ciphertext, hint, integration, updated_at from studio_project_secrets
              where project_id = ${projectId} order by name`,
        );
        return found.map((row) => ({
          name: row.name,
          ciphertext: row.ciphertext,
          integration: row.integration as IntegrationKind | null,
        }));
      });
    },

    putSecrets(
      projectId: string,
      secrets: readonly {
        name: string;
        ciphertext: string;
        hint: string;
        integration: IntegrationKind | null;
      }[],
    ) {
      return guarded(() =>
        as(async (tx) => {
          const ref = await services(tx, projectId);
          for (const secret of secrets) {
            const [updated] = await rows(
              z.object({ name: z.string() }),
              tx,
              sql`update studio_project_secrets set ciphertext = ${secret.ciphertext}, hint = ${secret.hint},
                    integration = ${secret.integration}, updated_at = now()
                  where project_id = ${projectId} and name = ${secret.name} returning name`,
            );
            if (updated !== undefined) continue;
            await tx.execute(
              sql`insert into studio_project_secrets (project_id, workspace_id, name, ciphertext, hint, integration, created_by)
                  values (${projectId}, ${ref.workspaceId}, ${secret.name}, ${secret.ciphertext}, ${secret.hint},
                          ${secret.integration}, nullif(current_setting('app.user_id', true), '')::uuid)`,
            );
          }
          const [total] = await rows(
            z.object({ n: count }),
            tx,
            sql`select count(*) as n from studio_project_secrets where project_id = ${projectId}`,
          );
          if ((total?.n ?? 0) > PROJECT_DATA_LIMITS.secrets)
            throw new DataRefusalError(
              "secret_limit",
              `A project keeps at most ${String(PROJECT_DATA_LIMITS.secrets)} variables.`,
            );
          return secrets.map((secret) => secret.name);
        }),
      );
    },

    deleteSecrets(projectId: string, names: readonly string[]) {
      return guarded(() =>
        as(async (tx) => {
          required(await project(tx, projectId), "There is no such project.");
          if (names.length === 0) return [];
          const deleted = await rows(
            z.object({ name: z.string() }),
            tx,
            sql`delete from studio_project_secrets where project_id = ${projectId}
                and name in (${sql.join(
                  names.map((name) => sql`${name}`),
                  sql`, `,
                )}) returning name`,
          );
          return deleted.map((row) => row.name);
        }),
      );
    },

    syncDomains(
      projectId: string,
      source: "hosted" | "deploy",
      domains: readonly { host: string; verified: boolean }[],
    ) {
      return guarded(() =>
        as(async (tx) => {
          const ref = await services(tx, projectId);
          const hosts = domains.map((domain) => domain.host.toLowerCase());
          await tx.execute(
            sql`delete from studio_project_domains where project_id = ${projectId} and source = ${source}
                ${hosts.length === 0 ? sql`` : sql`and host <> all(${textArray(hosts)})`}`,
          );
          for (const domain of domains)
            await tx.execute(
              sql`insert into studio_project_domains (project_id, workspace_id, source, host, verified)
                  values (${projectId}, ${ref.workspaceId}, ${source}, ${domain.host.toLowerCase()}, ${domain.verified})
                  on conflict (project_id, source, host) do update
                  set verified = excluded.verified, updated_at = now()`,
            );
          return hosts;
        }),
      );
    },

    async listIntegrations(projectId: string): Promise<IntegrationView[] | null> {
      return as(async (tx) => {
        if ((await project(tx, projectId)) === null) return null;
        const found = await rows(
          IntegrationRow,
          tx,
          sql`select kind, settings, env_names, last_test_at, last_test_ok, last_test_detail, updated_at
              from studio_project_integrations where project_id = ${projectId} order by kind`,
        );
        return found.map(integrationView);
      });
    },

    putIntegration(
      projectId: string,
      input: {
        kind: IntegrationKind;
        settings: Record<string, string>;
        envNames: readonly string[];
      },
    ) {
      return guarded(() =>
        as(async (tx) => {
          const ref = await services(tx, projectId);
          const [updated] = await rows(
            IntegrationRow,
            tx,
            sql`update studio_project_integrations set settings = ${JSON.stringify(input.settings)}::jsonb,
                  env_names = ${sql`array[${sql.join(
                    input.envNames.map((name) => sql`${name}`),
                    sql`, `,
                  )}]::text[]`},
                  last_test_at = null, last_test_ok = null, last_test_detail = null, updated_at = now()
                where project_id = ${projectId} and kind = ${input.kind}
                returning kind, settings, env_names, last_test_at, last_test_ok, last_test_detail, updated_at`,
          );
          if (updated !== undefined) return integrationView(updated);
          const [row] = await rows(
            IntegrationRow,
            tx,
            sql`insert into studio_project_integrations (project_id, workspace_id, kind, settings, env_names)
                values (${projectId}, ${ref.workspaceId}, ${input.kind}, ${JSON.stringify(input.settings)}::jsonb,
                        ${sql`array[${sql.join(
                          input.envNames.map((name) => sql`${name}`),
                          sql`, `,
                        )}]::text[]`})
                returning kind, settings, env_names, last_test_at, last_test_ok, last_test_detail, updated_at`,
          );
          return integrationView(required(row ?? null, "The integration was not saved."));
        }),
      );
    },

    recordTest(projectId: string, kind: IntegrationKind, outcome: { ok: boolean; detail: string }) {
      return as(async (tx) => {
        await tx.execute(
          sql`update studio_project_integrations set last_test_at = now(), last_test_ok = ${outcome.ok},
                last_test_detail = ${outcome.detail.slice(0, 300)}, updated_at = now()
              where project_id = ${projectId} and kind = ${kind}`,
        );
      });
    },

    deleteIntegration(projectId: string, kind: IntegrationKind) {
      return guarded(() =>
        as(async (tx) => {
          const [row] = await rows(
            z.object({ env_names: z.array(z.string()) }),
            tx,
            sql`delete from studio_project_integrations where project_id = ${projectId} and kind = ${kind} returning env_names`,
          );
          const removed = required(row ?? null, "That integration is not connected.");
          await tx.execute(
            sql`delete from studio_project_secrets where project_id = ${projectId} and integration = ${kind}`,
          );
          return removed.env_names;
        }),
      );
    },
  };
}

export type ProjectDataStore = ReturnType<typeof createDbProjectDataStore>;

export interface ResolvedDataKey {
  keyId: string;
  projectId: string;
  workspaceId: string;
  userId: string;
  access: DataKeyAccess;
  tables: string[] | null;
}

export async function resolveDataKey(
  db: Database,
  prefix: string,
  keyHash: string,
): Promise<ResolvedDataKey | null> {
  const [row] = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return rows(
      z.object({
        key_id: z.uuid(),
        project_id: z.uuid(),
        workspace_id: z.uuid(),
        user_id: z.uuid(),
        access: z.enum(["read", "read_write"]),
        tables: z.array(z.string()).nullable(),
      }),
      tx,
      sql`select * from resolve_studio_data_key(${prefix}, ${keyHash})`,
    );
  });
  return row === undefined
    ? null
    : {
        keyId: row.key_id,
        projectId: row.project_id,
        workspaceId: row.workspace_id,
        userId: row.user_id,
        access: row.access,
        tables: row.tables,
      };
}

export function createPublicDataReader(db: Database) {
  const asReader = <T>(fn: (tx: Executor) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role ${sql.identifier(PUBLIC_DATA_READER_ROLE)}`);
      return fn(tx);
    });
  return {
    table(projectId: string, name: string): Promise<StoredTable | null> {
      if (!z.uuid().safeParse(projectId).success) return Promise.resolve(null);
      return asReader((tx) => readTable(tx, projectId, name));
    },
    listRows(table: StoredTable, query: DataQuery): Promise<RowPage> {
      return asReader((tx) => listRowsIn(tx, table, query));
    },
    getRow(table: StoredTable, rowId: string): Promise<DataRow | null> {
      return asReader((tx) => getRowIn(tx, table, rowId));
    },
  };
}

export type PublicDataReader = ReturnType<typeof createPublicDataReader>;

export async function projectDataOrigins(db: Database, projectId: string): Promise<string[]> {
  if (!z.uuid().safeParse(projectId).success) return [];
  const [row] = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role delegate_app`);
    return rows(
      z.object({ origins: z.array(z.string()).nullable() }),
      tx,
      sql`select studio_data_origins(${projectId}::uuid) as origins`,
    );
  });
  return row?.origins ?? [];
}

export * from "./app-services";
export * from "./query";
export * from "./analytics";
