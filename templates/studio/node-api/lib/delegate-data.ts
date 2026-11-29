export type DataValue =
  string | number | boolean | null | DataValue[] | { [key: string]: DataValue };

export interface DataRow {
  id: string;
  created_at: string;
  updated_at: string;
  [column: string]: DataValue;
}

export type FilterOp = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "is";

export interface ListOptions {
  where?: Record<string, { op: FilterOp; value: string | number | boolean }>;
  sort?: string;
  limit?: number;
  offset?: number;
}

export interface Page<T extends DataRow> {
  rows: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface DataClient {
  readonly hosted: boolean;
  list<T extends DataRow = DataRow>(table: string, options?: ListOptions): Promise<Page<T>>;
  get<T extends DataRow = DataRow>(table: string, id: string): Promise<T | null>;
  insert<T extends DataRow = DataRow>(table: string, row: Record<string, DataValue>): Promise<T>;
  insertMany<T extends DataRow = DataRow>(
    table: string,
    rows: Record<string, DataValue>[],
  ): Promise<T[]>;
  update<T extends DataRow = DataRow>(
    table: string,
    id: string,
    patch: Record<string, DataValue>,
  ): Promise<T>;
  remove<T extends DataRow = DataRow>(table: string, id: string): Promise<T>;
}

export class DataApiError extends Error {
  override readonly name = "DataApiError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: readonly string[] = [],
  ) {
    super(message);
  }
}

const PREVIEW_PREFIX = "delegate-preview-only-";
const TABLE = /^[a-z][a-z0-9_]{0,47}$/;

function tablePath(table: string): string {
  if (!TABLE.test(table))
    throw new DataApiError(400, "invalid_request", `${table} is not a table name`);
  return table;
}

function query(options: ListOptions): string {
  const params = new URLSearchParams();
  for (const [column, filter] of Object.entries(options.where ?? {}))
    params.append(column, `${filter.op}.${String(filter.value)}`);
  if (options.sort !== undefined) params.set("sort", options.sort);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.offset !== undefined) params.set("offset", String(options.offset));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

async function failure(response: Response): Promise<DataApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const error =
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "object" &&
    body.error !== null
      ? (body.error as { code?: unknown; message?: unknown; issues?: unknown })
      : {};
  return new DataApiError(
    response.status,
    typeof error.code === "string" ? error.code : "error",
    typeof error.message === "string"
      ? error.message
      : `The data API answered ${String(response.status)}`,
    Array.isArray(error.issues)
      ? error.issues.filter((issue): issue is string => typeof issue === "string")
      : [],
  );
}

export function createDataClient(options: {
  url: string;
  key: string;
  fetch?: typeof fetch;
}): DataClient {
  const base = options.url.replace(/\/$/, "");
  const send = options.fetch ?? fetch;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await send(`${base}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${options.key}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as T;
  }
  return {
    hosted: true,
    list: (table, listOptions = {}) => call("GET", `${tablePath(table)}${query(listOptions)}`),
    async get(table, id) {
      try {
        return (await call<{ row: never }>("GET", `${tablePath(table)}/${encodeURIComponent(id)}`))
          .row;
      } catch (error) {
        if (error instanceof DataApiError && error.status === 404) return null;
        throw error;
      }
    },
    insert: async (table, row) => (await call<{ row: never }>("POST", tablePath(table), row)).row,
    insertMany: async (table, rows) =>
      (await call<{ rows: never[] }>("POST", tablePath(table), rows)).rows,
    update: async (table, id, patch) =>
      (await call<{ row: never }>("PATCH", `${tablePath(table)}/${encodeURIComponent(id)}`, patch))
        .row,
    remove: async (table, id) =>
      (await call<{ row: never }>("DELETE", `${tablePath(table)}/${encodeURIComponent(id)}`)).row,
  };
}

function compare(
  value: DataValue | undefined,
  op: FilterOp,
  wanted: string | number | boolean,
): boolean {
  if (op === "is")
    return wanted === "null"
      ? value === null || value === undefined
      : value !== null && value !== undefined;
  if (value === null || value === undefined) return op === "neq";
  if (op === "like") return String(value).toLowerCase().includes(String(wanted).toLowerCase());
  const left = typeof value === "number" ? value : String(value);
  const right = typeof value === "number" ? Number(wanted) : String(wanted);
  if (op === "eq") return left === right;
  if (op === "neq") return left !== right;
  if (op === "gt") return left > right;
  if (op === "gte") return left >= right;
  if (op === "lt") return left < right;
  return left <= right;
}

export function createMemoryDataClient(now: () => Date = () => new Date()): DataClient {
  const tables = new Map<string, DataRow[]>();
  const rowsOf = (table: string) => {
    const rows = tables.get(tablePath(table)) ?? [];
    tables.set(table, rows);
    return rows;
  };
  const find = (table: string, id: string) => {
    const row = rowsOf(table).find((entry) => entry.id === id);
    if (row === undefined) throw new DataApiError(404, "not_found", "There is no such row.");
    return row;
  };
  const make = (row: Record<string, DataValue>): DataRow => {
    const at = now().toISOString();
    return { ...row, id: crypto.randomUUID(), created_at: at, updated_at: at };
  };
  return {
    hosted: false,
    list<T extends DataRow>(table: string, options: ListOptions = {}) {
      const sort = options.sort ?? "-created_at";
      const desc = sort.startsWith("-");
      const column = desc ? sort.slice(1) : sort;
      const matching = rowsOf(table)
        .filter((row) =>
          Object.entries(options.where ?? {}).every(([name, filter]) =>
            compare(row[name], filter.op, filter.value),
          ),
        )
        .sort((a, b) => {
          const left = a[column] ?? null;
          const right = b[column] ?? null;
          const order =
            left === right ? 0 : left === null ? 1 : right === null ? -1 : left < right ? -1 : 1;
          return desc ? -order : order;
        });
      const limit = options.limit ?? 50;
      const offset = options.offset ?? 0;
      return Promise.resolve({
        rows: matching.slice(offset, offset + limit) as T[],
        total: matching.length,
        limit,
        offset,
      });
    },
    get<T extends DataRow>(table: string, id: string) {
      return Promise.resolve((rowsOf(table).find((row) => row.id === id) ?? null) as T | null);
    },
    insert<T extends DataRow>(table: string, row: Record<string, DataValue>) {
      const created = make(row);
      rowsOf(table).push(created);
      return Promise.resolve(created as T);
    },
    insertMany<T extends DataRow>(table: string, rows: Record<string, DataValue>[]) {
      const created = rows.map(make);
      rowsOf(table).push(...created);
      return Promise.resolve(created as T[]);
    },
    update<T extends DataRow>(table: string, id: string, patch: Record<string, DataValue>) {
      const row = find(table, id);
      Object.assign(row, patch, {
        id: row.id,
        created_at: row.created_at,
        updated_at: now().toISOString(),
      });
      return Promise.resolve(row as T);
    },
    remove<T extends DataRow>(table: string, id: string) {
      const row = find(table, id);
      const rows = rowsOf(table);
      rows.splice(rows.indexOf(row), 1);
      return Promise.resolve(row as T);
    },
  };
}

let fallback: DataClient | null = null;

export const MISSING_DATA_ENV =
  "DELEGATE_DATA_URL and DELEGATE_DATA_KEY are not set, so this app cannot reach its database. In Delegate, open Database, create a data key with “Also save as DELEGATE_DATA_KEY” on, then deploy again.";

export function dataClient(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DataClient {
  const url = env.DELEGATE_DATA_URL;
  const key = env.DELEGATE_DATA_KEY;
  const usable = (value: string | undefined): value is string =>
    value !== undefined && value.trim() !== "" && !value.startsWith(PREVIEW_PREFIX);
  const preview = (value: string | undefined) => value?.startsWith(PREVIEW_PREFIX) === true;
  if (usable(url) && usable(key)) return createDataClient({ url, key });
  if (env.NODE_ENV === "production" && !preview(url) && !preview(key))
    throw new Error(MISSING_DATA_ENV);
  fallback ??= createMemoryDataClient();
  return fallback;
}

export interface AppUser {
  id: string;
  email: string;
  createdAt: string;
  lastSignInAt: string | null;
  disabled: boolean;
}

export interface AppSession {
  token: string;
  expiresAt: string;
}

export interface AuthClient {
  signUp(email: string, password: string): Promise<{ user: AppUser; session: AppSession }>;
  signIn(email: string, password: string): Promise<{ user: AppUser; session: AppSession }>;
  me(sessionToken: string): Promise<AppUser | null>;
  signOut(sessionToken: string): Promise<void>;
  requestReset(email: string, redirectUrl: string): Promise<void>;
  confirmReset(resetToken: string, password: string): Promise<void>;
  forUser(sessionToken: string): DataClient;
}

export interface StoredFileInfo {
  id: string;
  name: string;
  contentType: string;
  bytes: number;
  sha256: string;
  ownerId: string | null;
  createdAt: string;
}

export interface StorageClient {
  list(bucket: string): Promise<StoredFileInfo[]>;
  upload(
    bucket: string,
    name: string,
    content: Uint8Array | Blob,
    contentType?: string,
  ): Promise<StoredFileInfo>;
  download(bucket: string, id: string): Promise<Uint8Array | null>;
  remove(bucket: string, id: string): Promise<void>;
  publicUrl(bucket: string, id: string): string;
}

const BUCKET = /^[a-z][a-z0-9_-]{0,47}$/;

function bucketPath(bucket: string): string {
  if (!BUCKET.test(bucket))
    throw new DataApiError(400, "invalid_request", `${bucket} is not a bucket name`);
  return bucket;
}

export function createAuthClient(options: {
  url: string;
  key?: string;
  clientIp?: string | null;
  fetch?: typeof fetch;
}): AuthClient {
  const base = options.url.replace(/\/$/, "");
  const send = options.fetch ?? fetch;
  const clientIp = options.clientIp?.split(",")[0]?.trim() ?? "";
  const server: Record<string, string> = {
    ...(options.key === undefined ? {} : { Authorization: `Bearer ${options.key}` }),
    ...(options.key === undefined || clientIp === "" ? {} : { "X-Delegate-Client-IP": clientIp }),
  };
  async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const response = await send(`${base}/auth/${path}`, {
      method,
      headers: {
        ...(token === undefined ? server : { Authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as T;
  }
  return {
    signUp: (email, password) => call("POST", "signup", { email, password }),
    signIn: (email, password) => call("POST", "signin", { email, password }),
    async me(sessionToken) {
      try {
        return (await call<{ user: AppUser }>("GET", "me", undefined, sessionToken)).user;
      } catch (error) {
        if (error instanceof DataApiError && error.status === 401) return null;
        throw error;
      }
    },
    async signOut(sessionToken) {
      await call("POST", "signout", undefined, sessionToken);
    },
    async requestReset(email, redirectUrl) {
      await call("POST", "reset", { email, redirectUrl });
    },
    async confirmReset(resetToken, password) {
      await call("POST", "reset/confirm", { token: resetToken, password });
    },
    forUser: (sessionToken) =>
      createDataClient({
        url: base,
        key: sessionToken,
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      }),
  };
}

export function createStorageClient(options: {
  url: string;
  token: string;
  fetch?: typeof fetch;
}): StorageClient {
  const base = options.url.replace(/\/$/, "");
  const send = options.fetch ?? fetch;
  const auth = { Authorization: `Bearer ${options.token}` };
  return {
    async list(bucket) {
      const response = await send(`${base}/storage/${bucketPath(bucket)}`, { headers: auth });
      if (!response.ok) throw await failure(response);
      return ((await response.json()) as { files: StoredFileInfo[] }).files;
    },
    async upload(bucket, name, content, contentType) {
      const type =
        contentType ??
        (content instanceof Blob && content.type !== ""
          ? content.type
          : "application/octet-stream");
      const body =
        content instanceof Blob ? content : new Blob([new Uint8Array(content)], { type });
      const response = await send(
        `${base}/storage/${bucketPath(bucket)}?name=${encodeURIComponent(name)}`,
        {
          method: "POST",
          headers: { ...auth, "Content-Type": type },
          body,
        },
      );
      if (!response.ok) throw await failure(response);
      return ((await response.json()) as { file: StoredFileInfo }).file;
    },
    async download(bucket, id) {
      const response = await send(
        `${base}/storage/${bucketPath(bucket)}/${encodeURIComponent(id)}`,
        { headers: auth },
      );
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response);
      return new Uint8Array(await response.arrayBuffer());
    },
    async remove(bucket, id) {
      const response = await send(
        `${base}/storage/${bucketPath(bucket)}/${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: auth,
        },
      );
      if (!response.ok) throw await failure(response);
    },
    publicUrl: (bucket, id) => `${base}/storage/${bucketPath(bucket)}/${encodeURIComponent(id)}`,
  };
}

function hostedUrl(): string | null {
  const url = process.env.DELEGATE_DATA_URL;
  return url === undefined || url.trim() === "" || url.startsWith(PREVIEW_PREFIX) ? null : url;
}

export function appAuth(options: { clientIp?: string | null } = {}): AuthClient | null {
  const url = hostedUrl();
  const key = process.env.DELEGATE_DATA_KEY;
  if (url === null) return null;
  return key === undefined || key.trim() === "" || key.startsWith(PREVIEW_PREFIX)
    ? createAuthClient({ url })
    : createAuthClient({ url, key, clientIp: options.clientIp ?? null });
}

export function appStorage(sessionToken?: string): StorageClient | null {
  const url = hostedUrl();
  const key = process.env.DELEGATE_DATA_KEY;
  const token =
    sessionToken ?? (key === undefined || key.startsWith(PREVIEW_PREFIX) ? undefined : key);
  return url === null || token === undefined || token.trim() === ""
    ? null
    : createStorageClient({ url, token });
}
