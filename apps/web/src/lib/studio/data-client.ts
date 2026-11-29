import {
  DataColumnSchema,
  DataKeyViewSchema,
  DataTableViewSchema,
  DataUsageSchema,
  DataValueSchema,
  IntegrationKindSchema,
  IntegrationViewSchema,
  ProjectSecretViewSchema,
  type CsvUpload,
  type DataColumnInput,
  type DataFilterOp,
  type DataRow,
  type DataValue,
  type IntegrationKind,
} from "@delegate/studio";
import { z } from "zod";

export type DataFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface DataClientError {
  status: number;
  code: string;
  message: string;
  issues: string[];
}

export type DataResult<T> = { ok: true; data: T } | { ok: false; error: DataClientError };

const ErrorBodySchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    issues: z.array(z.string()).optional(),
  }),
});

const DataRowSchema: z.ZodType<DataRow> = z
  .object({ id: z.string(), created_at: z.string(), updated_at: z.string() })
  .catchall(DataValueSchema);

export const DataOverviewSchema = z.object({
  usage: DataUsageSchema,
  tables: z.array(DataTableViewSchema),
  keys: z.array(DataKeyViewSchema),
  dataUrl: z.string(),
  encryption: z.boolean(),
  limits: z.object({
    columns: z.number().int(),
    keys: z.number().int(),
    importRows: z.number().int(),
    pageDefault: z.number().int(),
  }),
});
export type DataOverview = z.infer<typeof DataOverviewSchema>;

const TableReplySchema = z.object({ table: DataTableViewSchema });
const ColumnsReplySchema = z.object({ columns: z.array(DataColumnSchema) });
const DeletedReplySchema = z.object({ deleted: z.string() });
const RowReplySchema = z.object({ row: DataRowSchema });

export const RowPageSchema = z.object({
  rows: z.array(DataRowSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type RowPage = z.infer<typeof RowPageSchema>;

const ImportReplySchema = z.object({
  imported: z.number().int().nonnegative(),
  skippedColumns: z.array(z.string()),
});
export type ImportReply = z.infer<typeof ImportReplySchema>;

const KeyCreatedSchema = z.object({
  key: DataKeyViewSchema,
  secret: z.string().min(1),
  dataUrl: z.string(),
  savedForBuilds: z.boolean(),
});
export type KeyCreated = z.infer<typeof KeyCreatedSchema>;

const RevokedReplySchema = z.object({ revoked: z.string() });

export const IntegrationFieldViewSchema = z.object({
  env: z.string(),
  label: z.string(),
  secret: z.boolean(),
  required: z.boolean(),
  help: z.string(),
  pattern: z.string().optional(),
});
export type IntegrationFieldView = z.infer<typeof IntegrationFieldViewSchema>;

export const CatalogueEntrySchema = z.object({
  kind: IntegrationKindSchema,
  name: z.string(),
  summary: z.string(),
  docsUrl: z.string(),
  testLabel: z.string(),
  fields: z.array(IntegrationFieldViewSchema),
});
export type CatalogueEntry = z.infer<typeof CatalogueEntrySchema>;

export const ModelProviderSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string().nullable(),
  docsUrl: z.string(),
});
export type ModelProvider = z.infer<typeof ModelProviderSchema>;

export const IntegrationsOverviewSchema = z.object({
  catalogue: z.array(CatalogueEntrySchema),
  providers: z.array(ModelProviderSchema),
  integrations: z.array(IntegrationViewSchema),
  secrets: z.array(ProjectSecretViewSchema),
  github: z.object({ login: z.string().nullable(), connectPath: z.string() }),
  encryption: z.boolean(),
});
export type IntegrationsOverview = z.infer<typeof IntegrationsOverviewSchema>;

const IntegrationReplySchema = z.object({ integration: IntegrationViewSchema });
const SecretsReplySchema = z.object({ secrets: z.array(ProjectSecretViewSchema) });
const DisconnectedReplySchema = z.object({ disconnected: IntegrationKindSchema });

export const IntegrationTestSchema = z.object({
  kind: IntegrationKindSchema,
  ok: z.boolean(),
  detail: z.string(),
});
export type IntegrationTest = z.infer<typeof IntegrationTestSchema>;

export interface RowFilter {
  column: string;
  op: DataFilterOp;
  value: string;
}

export interface RowQuery {
  limit: number;
  offset: number;
  sort: { column: string; desc: boolean };
  filters: readonly RowFilter[];
}

export interface ConnectRequest {
  kind: IntegrationKind;
  provider?: string;
  values: Record<string, string>;
}

const NETWORK_MESSAGE = "Could not reach Delegate. Check your connection and try again.";

async function call<T>(
  fetcher: DataFetcher,
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit & { expect: readonly number[] },
): Promise<DataResult<T>> {
  const { expect, ...request } = init;
  let response: Response;
  try {
    response = await fetcher(path, { cache: "no-store", credentials: "same-origin", ...request });
  } catch {
    return {
      ok: false,
      error: { status: 0, code: "network", message: NETWORK_MESSAGE, issues: [] },
    };
  }
  const body: unknown = await response.json().catch(() => null);
  if (expect.includes(response.status)) {
    const parsed = schema.safeParse(body);
    if (parsed.success) return { ok: true, data: parsed.data };
    return {
      ok: false,
      error: {
        status: response.status,
        code: "unexpected",
        message: "The server sent a reply this page does not understand. Reload to try again.",
        issues: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
      },
    };
  }
  const failure = ErrorBodySchema.safeParse(body);
  return {
    ok: false,
    error: failure.success
      ? {
          status: response.status,
          code: failure.data.error.code,
          message: failure.data.error.message,
          issues: failure.data.error.issues ?? [],
        }
      : {
          status: response.status,
          code: "unexpected",
          message: `The server answered with an unexpected response (HTTP ${String(response.status)}).`,
          issues: [],
        },
  };
}

function send(method: "POST" | "PATCH" | "DELETE", body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

const segment = (value: string) => encodeURIComponent(value);

export const dataPath = (projectId: string) => `/api/studio/projects/${segment(projectId)}/data`;
export const integrationsPath = (projectId: string) =>
  `/api/studio/projects/${segment(projectId)}/integrations`;
export const exportPath = (projectId: string, table: string) =>
  `${dataPath(projectId)}/${segment(table)}/export`;

export function rowQueryString(query: RowQuery): string {
  const params = new URLSearchParams({
    limit: String(query.limit),
    offset: String(query.offset),
    sort: `${query.sort.desc ? "-" : ""}${query.sort.column}`,
  });
  for (const filter of query.filters) params.append(filter.column, `${filter.op}.${filter.value}`);
  return params.toString();
}

export interface DataClient {
  overview(projectId: string): Promise<DataResult<DataOverview>>;
  createTable(
    projectId: string,
    input: { name: string; columns: DataColumnInput[]; publicRead?: boolean },
  ): Promise<DataResult<z.infer<typeof TableReplySchema>>>;
  updateTable(
    projectId: string,
    table: string,
    input: { name?: string; publicRead?: boolean },
  ): Promise<DataResult<z.infer<typeof TableReplySchema>>>;
  deleteTable(projectId: string, table: string): Promise<DataResult<{ deleted: string }>>;
  addColumn(
    projectId: string,
    table: string,
    column: DataColumnInput,
  ): Promise<DataResult<z.infer<typeof ColumnsReplySchema>>>;
  updateColumn(
    projectId: string,
    table: string,
    name: string,
    column: DataColumnInput,
  ): Promise<DataResult<z.infer<typeof ColumnsReplySchema>>>;
  removeColumn(
    projectId: string,
    table: string,
    name: string,
  ): Promise<DataResult<z.infer<typeof ColumnsReplySchema>>>;
  listRows(projectId: string, table: string, query: RowQuery): Promise<DataResult<RowPage>>;
  insertRow(
    projectId: string,
    table: string,
    row: Record<string, DataValue>,
  ): Promise<DataResult<{ row: DataRow }>>;
  updateRow(
    projectId: string,
    table: string,
    rowId: string,
    row: Record<string, DataValue>,
  ): Promise<DataResult<{ row: DataRow }>>;
  deleteRow(projectId: string, table: string, rowId: string): Promise<DataResult<{ row: DataRow }>>;
  importCsv(projectId: string, table: string, csv: CsvUpload): Promise<DataResult<ImportReply>>;
  createKey(
    projectId: string,
    input: { name: string; saveForBuilds: boolean },
  ): Promise<DataResult<KeyCreated>>;
  revokeKey(projectId: string, keyId: string): Promise<DataResult<{ revoked: string }>>;
  integrations(projectId: string): Promise<DataResult<IntegrationsOverview>>;
  connect(
    projectId: string,
    request: ConnectRequest,
  ): Promise<DataResult<z.infer<typeof IntegrationReplySchema>>>;
  testIntegration(projectId: string, kind: IntegrationKind): Promise<DataResult<IntegrationTest>>;
  disconnect(
    projectId: string,
    kind: IntegrationKind,
  ): Promise<DataResult<z.infer<typeof DisconnectedReplySchema>>>;
  saveSecret(
    projectId: string,
    input: { name: string; value: string },
  ): Promise<DataResult<z.infer<typeof SecretsReplySchema>>>;
  removeSecret(
    projectId: string,
    name: string,
  ): Promise<DataResult<z.infer<typeof SecretsReplySchema>>>;
}

export function createDataClient(
  fetcher: DataFetcher = (input, init) => fetch(input, init),
): DataClient {
  const table = (projectId: string, name: string) => `${dataPath(projectId)}/${segment(name)}`;
  return {
    overview: (projectId) =>
      call(fetcher, dataPath(projectId), DataOverviewSchema, { expect: [200] }),
    createTable: (projectId, input) =>
      call(fetcher, dataPath(projectId), TableReplySchema, {
        ...send("POST", input),
        expect: [201],
      }),
    updateTable: (projectId, name, input) =>
      call(fetcher, table(projectId, name), TableReplySchema, {
        ...send("PATCH", input),
        expect: [200],
      }),
    deleteTable: (projectId, name) =>
      call(fetcher, table(projectId, name), DeletedReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
    addColumn: (projectId, name, column) =>
      call(fetcher, `${table(projectId, name)}/columns`, ColumnsReplySchema, {
        ...send("POST", column),
        expect: [200, 201],
      }),
    updateColumn: (projectId, name, columnName, column) =>
      call(
        fetcher,
        `${table(projectId, name)}/columns/${segment(columnName)}`,
        ColumnsReplySchema,
        {
          ...send("PATCH", column),
          expect: [200],
        },
      ),
    removeColumn: (projectId, name, columnName) =>
      call(
        fetcher,
        `${table(projectId, name)}/columns/${segment(columnName)}`,
        ColumnsReplySchema,
        {
          ...send("DELETE"),
          expect: [200],
        },
      ),
    listRows: (projectId, name, query) =>
      call(fetcher, `${table(projectId, name)}/rows?${rowQueryString(query)}`, RowPageSchema, {
        expect: [200],
      }),
    insertRow: (projectId, name, row) =>
      call(fetcher, `${table(projectId, name)}/rows`, RowReplySchema, {
        ...send("POST", { row }),
        expect: [201],
      }),
    updateRow: (projectId, name, rowId, row) =>
      call(fetcher, `${table(projectId, name)}/rows/${segment(rowId)}`, RowReplySchema, {
        ...send("PATCH", { row }),
        expect: [200],
      }),
    deleteRow: (projectId, name, rowId) =>
      call(fetcher, `${table(projectId, name)}/rows/${segment(rowId)}`, RowReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
    importCsv: (projectId, name, csv) =>
      call(fetcher, `${table(projectId, name)}/import`, ImportReplySchema, {
        ...send("POST", { name: csv.name, text: csv.text }),
        expect: [201],
      }),
    createKey: (projectId, input) =>
      call(fetcher, `${dataPath(projectId)}/_keys`, KeyCreatedSchema, {
        ...send("POST", input),
        expect: [201],
      }),
    revokeKey: (projectId, keyId) =>
      call(fetcher, `${dataPath(projectId)}/_keys/${segment(keyId)}`, RevokedReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
    integrations: (projectId) =>
      call(fetcher, integrationsPath(projectId), IntegrationsOverviewSchema, { expect: [200] }),
    connect: (projectId, request) =>
      call(fetcher, integrationsPath(projectId), IntegrationReplySchema, {
        ...send("POST", request),
        expect: [201],
      }),
    testIntegration: (projectId, kind) =>
      call(fetcher, `${integrationsPath(projectId)}/test`, IntegrationTestSchema, {
        ...send("POST", { kind }),
        expect: [200],
      }),
    disconnect: (projectId, kind) =>
      call(fetcher, `${integrationsPath(projectId)}/${segment(kind)}`, DisconnectedReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
    saveSecret: (projectId, input) =>
      call(fetcher, `${integrationsPath(projectId)}/secrets`, SecretsReplySchema, {
        ...send("POST", input),
        expect: [201],
      }),
    removeSecret: (projectId, name) =>
      call(fetcher, `${integrationsPath(projectId)}/secrets/${segment(name)}`, SecretsReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
  };
}
