import {
  DataColumnSchema,
  DataKeyViewSchema,
  DataQueryResultSchema,
  DataTableViewSchema,
  DataUsageSchema,
  DataValueSchema,
  IntegrationKindSchema,
  IntegrationViewSchema,
  ProjectSecretViewSchema,
  type CsvUpload,
  type DataColumnInput,
  type DataFilterOp,
  type DataKeyAccess,
  type DataQueryResult,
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
  buildsKeyPrefix: z.string().nullable(),
  expiresAt: z.string().nullable(),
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

const RevokedReplySchema = z.object({ revoked: z.string(), removedFromBuilds: z.boolean() });
export type RevokedReply = z.infer<typeof RevokedReplySchema>;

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

export const AppUserViewSchema = z.object({
  id: z.string().min(1),
  email: z.string(),
  createdAt: z.string(),
  lastSignInAt: z.string().nullable(),
  disabled: z.boolean(),
});
export type AppUserView = z.infer<typeof AppUserViewSchema>;

export const SIGNUP_MODES = ["open", "invite", "closed"] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

export const AppInviteSchema = z.object({ email: z.string(), createdAt: z.string() });
export type AppInvite = z.infer<typeof AppInviteSchema>;

export const UsersOverviewSchema = z.object({
  users: z.array(AppUserViewSchema),
  resetAvailable: z.boolean(),
  signups: z.enum(SIGNUP_MODES),
  invites: z.array(AppInviteSchema),
  expiresAt: z.string().nullable(),
  limits: z.object({ users: z.number().int(), invites: z.number().int() }),
});
export type UsersOverview = z.infer<typeof UsersOverviewSchema>;

const SignupsReplySchema = z.object({ signups: z.enum(SIGNUP_MODES) });
const InviteReplySchema = z.object({ invite: AppInviteSchema });
const EndedReplySchema = z.object({ ended: z.number().int().nonnegative() });

const UserReplySchema = z.object({ user: AppUserViewSchema });

const RemovedReplySchema = z.union([
  z.object({ deleted: z.union([z.string(), z.boolean()]) }),
  z.null(),
]);
export type RemovedReply = z.infer<typeof RemovedReplySchema>;

export const BucketViewSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  publicRead: z.boolean(),
  ownedFiles: z.boolean(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type BucketView = z.infer<typeof BucketViewSchema>;

export const StorageUsageSchema = z.object({
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  limit: z.number().int(),
  fileLimit: z.number().int(),
});
export type StorageUsage = z.infer<typeof StorageUsageSchema>;

export const StorageOverviewSchema = z.object({
  buckets: z.array(BucketViewSchema),
  usage: StorageUsageSchema,
  publicBase: z.string(),
  expiresAt: z.string().nullable(),
});
export type StorageOverview = z.infer<typeof StorageOverviewSchema>;

const BucketReplySchema = z.object({ bucket: BucketViewSchema });

export const StoredFileViewSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  contentType: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string(),
  ownerId: z.string().nullable(),
  createdAt: z.string(),
});
export type StoredFileView = z.infer<typeof StoredFileViewSchema>;

const FilesReplySchema = z.object({ files: z.array(StoredFileViewSchema) });
const FileReplySchema = z.object({ file: StoredFileViewSchema });

export const BUCKET_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/;

export interface BucketInput {
  name: string;
  publicRead: boolean;
  ownedFiles: boolean;
}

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
      : response.status === 413
        ? {
            status: 413,
            code: "too_large",
            message: "This request is larger than this deployment accepts, so it was refused.",
            issues: [],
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
export const projectExportPath = (projectId: string) => `${dataPath(projectId)}/_export`;
export const usersPath = (projectId: string) => `${dataPath(projectId)}/_users`;
export const bucketsPath = (projectId: string) => `${dataPath(projectId)}/_buckets`;
export const bucketFilesPath = (projectId: string, bucket: string) =>
  `${bucketsPath(projectId)}/${segment(bucket)}/files`;
export const fileDownloadPath = (projectId: string, bucket: string, fileId: string) =>
  `${bucketFilesPath(projectId, bucket)}/${segment(fileId)}`;
export const publicFileUrl = (publicBase: string, bucket: string, fileId: string) =>
  `${publicBase.replace(/\/+$/, "")}/${segment(bucket)}/${segment(fileId)}`;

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
    input: { name?: string; publicRead?: boolean; publicInsert?: boolean; ownedRows?: boolean },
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
    input: {
      name: string;
      saveForBuilds: boolean;
      access: DataKeyAccess;
      tables: string[] | null;
    },
  ): Promise<DataResult<KeyCreated>>;
  revokeKey(projectId: string, keyId: string): Promise<DataResult<RevokedReply>>;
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
  users(projectId: string): Promise<DataResult<UsersOverview>>;
  setUserDisabled(
    projectId: string,
    userId: string,
    disabled: boolean,
  ): Promise<DataResult<{ user: AppUserView }>>;
  deleteUser(projectId: string, userId: string): Promise<DataResult<RemovedReply>>;
  setSignups(projectId: string, signups: SignupMode): Promise<DataResult<{ signups: SignupMode }>>;
  invite(projectId: string, email: string): Promise<DataResult<{ invite: AppInvite }>>;
  removeInvite(projectId: string, email: string): Promise<DataResult<RemovedReply>>;
  signOutUser(projectId: string, userId: string): Promise<DataResult<{ ended: number }>>;
  storage(projectId: string): Promise<DataResult<StorageOverview>>;
  runQuery(projectId: string, sql: string): Promise<DataResult<DataQueryResult>>;
  createBucket(projectId: string, input: BucketInput): Promise<DataResult<{ bucket: BucketView }>>;
  updateBucket(
    projectId: string,
    bucket: string,
    input: { publicRead?: boolean; ownedFiles?: boolean },
  ): Promise<DataResult<{ bucket: BucketView }>>;
  deleteBucket(projectId: string, bucket: string): Promise<DataResult<RemovedReply>>;
  listFiles(projectId: string, bucket: string): Promise<DataResult<{ files: StoredFileView[] }>>;
  uploadFile(
    projectId: string,
    bucket: string,
    file: File,
  ): Promise<DataResult<{ file: StoredFileView }>>;
  deleteFile(projectId: string, bucket: string, fileId: string): Promise<DataResult<RemovedReply>>;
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
    users: (projectId) =>
      call(fetcher, usersPath(projectId), UsersOverviewSchema, { expect: [200] }),
    setUserDisabled: (projectId, userId, disabled) =>
      call(fetcher, `${usersPath(projectId)}/${segment(userId)}`, UserReplySchema, {
        ...send("PATCH", { disabled }),
        expect: [200],
      }),
    deleteUser: (projectId, userId) =>
      call(fetcher, `${usersPath(projectId)}/${segment(userId)}`, RemovedReplySchema, {
        ...send("DELETE"),
        expect: [200, 204],
      }),
    setSignups: (projectId, signups) =>
      call(fetcher, usersPath(projectId), SignupsReplySchema, {
        ...send("PATCH", { signups }),
        expect: [200],
      }),
    invite: (projectId, email) =>
      call(fetcher, `${usersPath(projectId)}/_invites`, InviteReplySchema, {
        ...send("POST", { email }),
        expect: [201],
      }),
    removeInvite: (projectId, email) =>
      call(fetcher, `${usersPath(projectId)}/_invites/${segment(email)}`, RemovedReplySchema, {
        ...send("DELETE"),
        expect: [200],
      }),
    signOutUser: (projectId, userId) =>
      call(fetcher, `${usersPath(projectId)}/${segment(userId)}/signout`, EndedReplySchema, {
        ...send("POST"),
        expect: [200],
      }),
    storage: (projectId) =>
      call(fetcher, bucketsPath(projectId), StorageOverviewSchema, { expect: [200] }),
    runQuery: (projectId, sql) =>
      call(fetcher, `${dataPath(projectId)}/_query`, DataQueryResultSchema, {
        ...send("POST", { sql }),
        expect: [200],
      }),
    createBucket: (projectId, input) =>
      call(fetcher, bucketsPath(projectId), BucketReplySchema, {
        ...send("POST", input),
        expect: [201],
      }),
    updateBucket: (projectId, bucket, input) =>
      call(fetcher, `${bucketsPath(projectId)}/${segment(bucket)}`, BucketReplySchema, {
        ...send("PATCH", input),
        expect: [200],
      }),
    deleteBucket: (projectId, bucket) =>
      call(fetcher, `${bucketsPath(projectId)}/${segment(bucket)}`, RemovedReplySchema, {
        ...send("DELETE"),
        expect: [200, 204],
      }),
    listFiles: (projectId, bucket) =>
      call(fetcher, bucketFilesPath(projectId, bucket), FilesReplySchema, { expect: [200] }),
    uploadFile: (projectId, bucket, file) =>
      call(
        fetcher,
        `${bucketFilesPath(projectId, bucket)}?name=${encodeURIComponent(file.name)}`,
        FileReplySchema,
        {
          method: "POST",
          headers: { "content-type": file.type === "" ? "application/octet-stream" : file.type },
          body: file,
          expect: [201],
        },
      ),
    deleteFile: (projectId, bucket, fileId) =>
      call(fetcher, fileDownloadPath(projectId, bucket, fileId), RemovedReplySchema, {
        ...send("DELETE"),
        expect: [200, 204],
      }),
  };
}
