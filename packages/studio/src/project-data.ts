import { z } from "zod";

import { EnvVarNameSchema, type EnvVarSpec } from "./fullstack";

export const PROJECT_DATA_LIMITS = {
  tables: 20,
  rows: 10_000,
  bytes: 10_485_760,
  columns: 40,
  rowBytes: 65_536,
  textChars: 10_000,
  pageMax: 200,
  pageDefault: 50,
  filters: 8,
  importRows: 2_000,
  keys: 5,
  secrets: 40,
  secretBytes: 8_192,
} as const;

export const DATA_RESERVED_NAMES = ["id", "created_at", "updated_at", "owner_id"] as const;

export const DataIdentifierSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,47}$/, {
    error: "Use lowercase letters, digits and underscores, starting with a letter (48 at most)",
  })
  .refine((name) => !(DATA_RESERVED_NAMES as readonly string[]).includes(name), {
    error: "id, created_at, updated_at and owner_id are kept for every row",
  });

export const DATA_RESERVED_TABLES = ["auth", "storage"] as const;

export const DataTableNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,47}$/, {
    error: "Use lowercase letters, digits and underscores, starting with a letter (48 at most)",
  })
  .refine((name) => !(DATA_RESERVED_TABLES as readonly string[]).includes(name), {
    error: "auth and storage are kept for the Data API",
  });

export const DATA_COLUMN_TYPES = [
  "text",
  "number",
  "integer",
  "boolean",
  "datetime",
  "json",
  "reference",
] as const;
export const DataColumnTypeSchema = z.enum(DATA_COLUMN_TYPES);
export type DataColumnType = z.infer<typeof DataColumnTypeSchema>;

export type DataValue =
  string | number | boolean | null | DataValue[] | { [key: string]: DataValue };

export const DataValueSchema: z.ZodType<DataValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(DataValueSchema),
    z.record(z.string(), DataValueSchema),
  ]),
);

export const DataColumnSchema = z
  .strictObject({
    name: DataIdentifierSchema,
    type: DataColumnTypeSchema,
    required: z.boolean().default(false),
    unique: z.boolean().default(false),
    default: DataValueSchema.optional(),
    references: DataTableNameSchema.optional(),
  })
  .superRefine((column, ctx) => {
    if (column.type === "reference" && column.references === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["references"],
        message: "Name the table it points to",
      });
    if (column.type !== "reference" && column.references !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["references"],
        message: "Only reference columns point to a table",
      });
    if (column.unique && column.type === "json")
      ctx.addIssue({ code: "custom", path: ["unique"], message: "JSON columns cannot be unique" });
    if (column.default !== undefined && column.default !== null) {
      const checked = checkValue(column, column.default);
      if (!checked.ok)
        ctx.addIssue({ code: "custom", path: ["default"], message: checked.message });
      if (column.unique)
        ctx.addIssue({
          code: "custom",
          path: ["default"],
          message: "A unique column cannot have a default",
        });
      if (column.type === "reference")
        ctx.addIssue({ code: "custom", path: ["default"], message: "A reference has no default" });
    }
  });
export type DataColumn = z.output<typeof DataColumnSchema>;
export type DataColumnInput = z.input<typeof DataColumnSchema>;

export const DataColumnsSchema = z
  .array(DataColumnSchema)
  .max(PROJECT_DATA_LIMITS.columns)
  .refine((columns) => new Set(columns.map((c) => c.name)).size === columns.length, {
    error: "Each column name is used once",
  });

export const DataTableViewSchema = z.strictObject({
  id: z.uuid(),
  name: DataTableNameSchema,
  columns: z.array(DataColumnSchema),
  publicRead: z.boolean(),
  publicInsert: z.boolean(),
  ownedRows: z.boolean(),
  rows: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DataTableView = z.infer<typeof DataTableViewSchema>;

export const DataUsageSchema = z.strictObject({
  tables: z.number().int().nonnegative(),
  rows: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  limits: z.strictObject({
    tables: z.number().int(),
    rows: z.number().int(),
    bytes: z.number().int(),
  }),
});
export type DataUsage = z.infer<typeof DataUsageSchema>;

export interface DataRow {
  id: string;
  created_at: string;
  updated_at: string;
  [column: string]: DataValue;
}

export const DATA_FILTER_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "like", "is"] as const;
export const DataFilterOpSchema = z.enum(DATA_FILTER_OPS);
export type DataFilterOp = z.infer<typeof DataFilterOpSchema>;

export interface DataFilter {
  column: string;
  op: DataFilterOp;
  value: DataValue;
}

export interface DataQuery {
  filters: DataFilter[];
  sort: { column: string; desc: boolean };
  limit: number;
  offset: number;
}

export type DataValueCheck = { ok: true; value: DataValue } | { ok: false; message: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normaliseDateTime(raw: string): string | null {
  const text = raw.trim();
  if (!ISO_DATE.test(text) && !ISO_DATETIME.test(text)) return null;
  const at = new Date(ISO_DATE.test(text) ? `${text}T00:00:00Z` : text.replace(" ", "T"));
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export function checkValue(
  column: Pick<DataColumn, "name" | "type">,
  value: DataValue,
): DataValueCheck {
  const fail = (message: string): DataValueCheck => ({
    ok: false,
    message: `${column.name}: ${message}`,
  });
  if (value === null) return { ok: true, value: null };
  switch (column.type) {
    case "text":
      if (typeof value !== "string") return fail("expects text");
      if (value.length > PROJECT_DATA_LIMITS.textChars)
        return fail(`text is longer than ${String(PROJECT_DATA_LIMITS.textChars)} characters`);
      return { ok: true, value };
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return fail("expects a number");
      return { ok: true, value };
    case "integer":
      if (typeof value !== "number" || !Number.isSafeInteger(value))
        return fail("expects a whole number");
      return { ok: true, value };
    case "boolean":
      if (typeof value !== "boolean") return fail("expects true or false");
      return { ok: true, value };
    case "datetime": {
      if (typeof value !== "string") return fail("expects an ISO date or date and time");
      const normalised = normaliseDateTime(value);
      return normalised === null
        ? fail("expects an ISO date or date and time")
        : { ok: true, value: normalised };
    }
    case "json":
      return { ok: true, value };
    case "reference":
      if (typeof value !== "string" || !UUID.test(value)) return fail("expects the id of a row");
      return { ok: true, value: value.toLowerCase() };
  }
}

export type RowCheck =
  { ok: true; data: Record<string, DataValue> } | { ok: false; issues: string[] };

export function checkRow(
  columns: readonly DataColumn[],
  input: unknown,
  mode: "insert" | "update",
): RowCheck {
  const parsed = z.record(z.string(), DataValueSchema).safeParse(input);
  if (!parsed.success) return { ok: false, issues: ["The row is a JSON object of column values"] };
  const issues: string[] = [];
  const data: Record<string, DataValue> = {};
  const known = new Map(columns.map((column) => [column.name, column]));
  for (const key of Object.keys(parsed.data))
    if (!known.has(key) && !(DATA_RESERVED_NAMES as readonly string[]).includes(key))
      issues.push(`${key}: there is no such column`);
  for (const column of columns) {
    const present = Object.hasOwn(parsed.data, column.name);
    if (!present) {
      if (mode === "update") continue;
      if (column.default !== undefined) {
        data[column.name] = column.default;
        continue;
      }
      if (column.required) issues.push(`${column.name}: is required`);
      else data[column.name] = null;
      continue;
    }
    const raw = parsed.data[column.name] ?? null;
    if (raw === null && column.required) {
      issues.push(`${column.name}: is required`);
      continue;
    }
    const checked = checkValue(column, raw);
    if (checked.ok) data[column.name] = checked.value;
    else issues.push(checked.message);
  }
  const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
  if (bytes > PROJECT_DATA_LIMITS.rowBytes)
    issues.push(`The row is larger than ${String(PROJECT_DATA_LIMITS.rowBytes / 1024)} KB`);
  return issues.length === 0 ? { ok: true, data } : { ok: false, issues: issues.slice(0, 12) };
}

const BUILTIN_SORT = ["id", "created_at", "updated_at"] as const;

const BUILTIN_FILTER_COLUMNS: ReadonlyMap<string, DataColumn> = new Map<string, DataColumn>([
  ["id", { name: "id", type: "reference", required: true, unique: true, references: "self" }],
  ["created_at", { name: "created_at", type: "datetime", required: true, unique: false }],
  ["updated_at", { name: "updated_at", type: "datetime", required: true, unique: false }],
]);

function filterValue(column: DataColumn | null, op: DataFilterOp, raw: string): DataValueCheck {
  if (op === "is") {
    if (raw === "null" || raw === "notnull") return { ok: true, value: raw };
    return { ok: false, message: "is takes null or notnull" };
  }
  if (column === null) return { ok: true, value: raw };
  if (op === "like") {
    if (column.type !== "text")
      return { ok: false, message: `${column.name}: like works on text columns` };
    return { ok: true, value: raw.slice(0, 200) };
  }
  if (column.type === "json")
    return { ok: false, message: `${column.name}: JSON columns only take is` };
  if (
    (op === "gt" || op === "gte" || op === "lt" || op === "lte") &&
    (column.type === "boolean" || column.type === "reference")
  )
    return { ok: false, message: `${column.name}: ${op} does not apply to ${column.type} columns` };
  switch (column.type) {
    case "number":
    case "integer": {
      const value = Number(raw);
      return raw.trim() === "" || !Number.isFinite(value)
        ? { ok: false, message: `${column.name}: expects a number` }
        : { ok: true, value };
    }
    case "boolean":
      if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" };
      return { ok: false, message: `${column.name}: expects true or false` };
    default:
      return checkValue(column, raw);
  }
}

export type QueryParse = { ok: true; query: DataQuery } | { ok: false; issues: string[] };

export function parseDataQuery(
  columns: readonly DataColumn[],
  params: URLSearchParams,
): QueryParse {
  const issues: string[] = [];
  const known = new Map(columns.map((column) => [column.name, column]));
  const limitRaw = params.get("limit");
  const offsetRaw = params.get("offset");
  const limit = limitRaw === null ? PROJECT_DATA_LIMITS.pageDefault : Number(limitRaw);
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > PROJECT_DATA_LIMITS.pageMax)
    issues.push(`limit: between 1 and ${String(PROJECT_DATA_LIMITS.pageMax)}`);
  if (!Number.isInteger(offset) || offset < 0 || offset > PROJECT_DATA_LIMITS.rows)
    issues.push("offset: a whole number from 0");
  const sortRaw = params.get("sort") ?? "-created_at";
  const desc = sortRaw.startsWith("-");
  const sortColumn = desc ? sortRaw.slice(1) : sortRaw;
  if (!known.has(sortColumn) && !(BUILTIN_SORT as readonly string[]).includes(sortColumn))
    issues.push(`sort: there is no column ${sortColumn.slice(0, 48)}`);
  else if (known.get(sortColumn)?.type === "json")
    issues.push("sort: JSON columns cannot be sorted");
  const filters: DataFilter[] = [];
  for (const [key, raw] of params.entries()) {
    if (key === "limit" || key === "offset" || key === "sort") continue;
    const column = known.get(key) ?? BUILTIN_FILTER_COLUMNS.get(key) ?? null;
    if (column === null) {
      issues.push(`${key.slice(0, 48)}: there is no such column`);
      continue;
    }
    const dot = raw.indexOf(".");
    const op = DataFilterOpSchema.safeParse(dot === -1 ? raw : raw.slice(0, dot));
    if (!op.success || dot === -1) {
      issues.push(`${key}: write the filter as op.value, for example eq.42`);
      continue;
    }
    const value = filterValue(column, op.data, raw.slice(dot + 1));
    if (!value.ok) {
      issues.push(value.message);
      continue;
    }
    filters.push({ column: key, op: op.data, value: value.value });
  }
  if (filters.length > PROJECT_DATA_LIMITS.filters)
    issues.push(`At most ${String(PROJECT_DATA_LIMITS.filters)} filters`);
  if (issues.length > 0) return { ok: false, issues: issues.slice(0, 8) };
  return { ok: true, query: { filters, sort: { column: sortColumn, desc }, limit, offset } };
}

export const DATA_KEY_PREFIX = "dpd_" as const;
export const DataKeyPrefixSchema = z.string().regex(/^dpd_[A-Za-z0-9_-]{8}$/);

export const DATA_KEY_ACCESS = ["read", "read_write"] as const;
export const DataKeyAccessSchema = z.enum(DATA_KEY_ACCESS);
export type DataKeyAccess = z.infer<typeof DataKeyAccessSchema>;

export const DataKeyTablesSchema = z
  .array(DataTableNameSchema)
  .min(1)
  .max(PROJECT_DATA_LIMITS.tables)
  .refine((names) => new Set(names).size === names.length, {
    error: "Each table is named once",
  });

export const DataKeyViewSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  access: DataKeyAccessSchema,
  tables: z.array(DataTableNameSchema).nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type DataKeyView = z.infer<typeof DataKeyViewSchema>;

export const PlannedDataTableSchema = z.strictObject({
  name: DataTableNameSchema,
  columns: DataColumnsSchema,
});
export type PlannedDataTable = z.infer<typeof PlannedDataTableSchema>;

export const DATA_CLIENT_TEMPLATES: readonly string[] = ["next-fullstack", "node-api"];

export const DATA_ENV = {
  url: "DELEGATE_DATA_URL",
  key: "DELEGATE_DATA_KEY",
} as const;

export const INTEGRATION_KINDS = [
  "stripe",
  "resend",
  "model",
  "github",
  "slack",
  "discord",
  "webhook",
  "postgres",
] as const;
export const IntegrationKindSchema = z.enum(INTEGRATION_KINDS);
export type IntegrationKind = z.infer<typeof IntegrationKindSchema>;

export interface IntegrationField {
  env: string;
  label: string;
  secret: boolean;
  required: boolean;
  help: string;
  pattern?: RegExp;
}

export interface IntegrationDefinition {
  kind: IntegrationKind;
  name: string;
  summary: string;
  docsUrl: string;
  fields: readonly IntegrationField[];
  testLabel: string;
}

export const INTEGRATION_CATALOGUE: Readonly<Record<IntegrationKind, IntegrationDefinition>> = {
  stripe: {
    kind: "stripe",
    name: "Stripe",
    summary:
      "Payments in test mode. The generated app creates Checkout sessions with your test key.",
    docsUrl: "https://dashboard.stripe.com/test/apikeys",
    fields: [
      {
        env: "STRIPE_SECRET_KEY",
        label: "Secret key (test mode)",
        secret: true,
        required: true,
        help: "Starts with sk_test_. Live keys are refused here.",
        pattern: /^(?:sk|rk)_test_[A-Za-z0-9]{10,}$/,
      },
      {
        env: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
        label: "Publishable key (test mode)",
        secret: false,
        required: false,
        help: "Starts with pk_test_; safe to show in the browser.",
        pattern: /^pk_test_[A-Za-z0-9]{10,}$/,
      },
    ],
    testLabel: "Reads your test balance from Stripe",
  },
  resend: {
    kind: "resend",
    name: "Resend",
    summary: "Transactional email from the generated app.",
    docsUrl: "https://resend.com/api-keys",
    fields: [
      {
        env: "RESEND_API_KEY",
        label: "API key",
        secret: true,
        required: true,
        help: "Starts with re_.",
        pattern: /^re_[A-Za-z0-9_]{8,}$/,
      },
      {
        env: "RESEND_FROM",
        label: "From address",
        secret: false,
        required: false,
        help: "A sender on a domain you verified in Resend, for example hello@yourdomain.com.",
        pattern: /^[^\s@<>]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i,
      },
    ],
    testLabel: "Lists your Resend domains",
  },
  model: {
    kind: "model",
    name: "AI model",
    summary:
      "A model key for the app's own AI features, from the providers Delegate already supports.",
    docsUrl: "https://platform.openai.com/docs/api-reference",
    fields: [
      {
        env: "AI_API_KEY",
        label: "API key",
        secret: true,
        required: true,
        help: "The key of the provider you choose.",
      },
      {
        env: "AI_BASE_URL",
        label: "Base URL",
        secret: false,
        required: true,
        help: "Filled in from the provider; an OpenAI-compatible endpoint.",
        pattern: /^https:\/\/[^\s]{4,300}$/,
      },
      {
        env: "AI_PROVIDER",
        label: "Provider",
        secret: false,
        required: true,
        help: "The provider id from Delegate's catalogue.",
        pattern: /^[a-z0-9-]{2,40}$/,
      },
    ],
    testLabel: "Lists the models your key can use",
  },
  github: {
    kind: "github",
    name: "GitHub",
    summary:
      "Pull requests to your own repository through the GitHub connection you already use in Delegate.",
    docsUrl: "https://docs.github.com/en/apps",
    fields: [],
    testLabel: "Looks up the connected GitHub account",
  },
  slack: {
    kind: "slack",
    name: "Slack",
    summary: "Posts messages to a channel through an incoming webhook.",
    docsUrl: "https://api.slack.com/messaging/webhooks",
    fields: [
      {
        env: "SLACK_WEBHOOK_URL",
        label: "Incoming webhook URL",
        secret: true,
        required: true,
        help: "Starts with https://hooks.slack.com/services/.",
        pattern: /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,200}$/,
      },
    ],
    testLabel: "Posts a short test message",
  },
  discord: {
    kind: "discord",
    name: "Discord",
    summary: "Posts messages to a channel through a channel webhook.",
    docsUrl: "https://support.discord.com/hc/en-us/articles/228383668",
    fields: [
      {
        env: "DISCORD_WEBHOOK_URL",
        label: "Channel webhook URL",
        secret: true,
        required: true,
        help: "Starts with https://discord.com/api/webhooks/.",
        pattern:
          /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,120}$/,
      },
    ],
    testLabel: "Posts a short test message",
  },
  webhook: {
    kind: "webhook",
    name: "Webhook",
    summary: "Sends JSON events from the generated app to any https endpoint you own.",
    docsUrl: "https://www.standardwebhooks.com/",
    fields: [
      {
        env: "WEBHOOK_URL",
        label: "Endpoint URL",
        secret: true,
        required: true,
        help: "An https address on the public internet.",
        pattern: /^https:\/\/[^\s]{4,2000}$/,
      },
      {
        env: "WEBHOOK_SECRET",
        label: "Signing secret",
        secret: true,
        required: false,
        help: "Optional; the app signs each request with it.",
      },
    ],
    testLabel: "Sends a test event",
  },
  postgres: {
    kind: "postgres",
    name: "External Postgres",
    summary: "Your own Supabase or Neon database instead of the project database.",
    docsUrl: "https://neon.com/docs/connect/connect-from-any-app",
    fields: [
      {
        env: "DATABASE_URL",
        label: "Connection string",
        secret: true,
        required: true,
        help: "postgres://user:password@host/db from Supabase or Neon.",
        pattern: /^postgres(?:ql)?:\/\/[^\s]{8,2000}$/,
      },
    ],
    testLabel: "Checks the host is a public Supabase or Neon address",
  },
};

export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
export const SecretNameSchema = EnvVarNameSchema;

export const ProjectSecretViewSchema = z.strictObject({
  name: z.string(),
  hint: z.string(),
  integration: IntegrationKindSchema.nullable(),
  updatedAt: z.string(),
});
export type ProjectSecretView = z.infer<typeof ProjectSecretViewSchema>;

export const IntegrationViewSchema = z.strictObject({
  kind: IntegrationKindSchema,
  settings: z.record(z.string(), z.string()),
  envNames: z.array(z.string()),
  lastTest: z.strictObject({ at: z.string(), ok: z.boolean(), detail: z.string() }).nullable(),
  updatedAt: z.string(),
});
export type IntegrationView = z.infer<typeof IntegrationViewSchema>;

export interface ProjectServicesContext {
  tables: { name: string; columns: DataColumn[]; ownedRows?: boolean }[];
  buckets?: { name: string; publicRead: boolean; ownedFiles: boolean }[];
  appUsers?: boolean;
  integrations: { kind: IntegrationKind; envNames: string[] }[];
  envSpecs: EnvVarSpec[];
}

export function integrationEnvSpecs(
  integrations: readonly { kind: IntegrationKind; envNames: readonly string[] }[],
): EnvVarSpec[] {
  const specs: EnvVarSpec[] = [];
  for (const integration of integrations) {
    const definition = INTEGRATION_CATALOGUE[integration.kind];
    for (const field of definition.fields) {
      if (!integration.envNames.includes(field.env)) continue;
      specs.push({
        name: field.env,
        kind: field.secret ? "secret" : field.env.startsWith("NEXT_PUBLIC_") ? "public" : "url",
        purpose: `${definition.name}: ${field.label}`.slice(0, 160),
        feature:
          integration.kind === "stripe"
            ? "payments"
            : integration.kind === "postgres"
              ? "database"
              : "api",
        whereToGet: definition.docsUrl,
        requiredForDeploy: field.required,
      });
    }
  }
  return specs;
}

export function describeProjectServices(context: ProjectServicesContext): string {
  const lines: string[] = [];
  if (context.tables.length > 0) {
    lines.push(
      `Project database (hosted by Delegate): read and write it only through the typed client in lib/delegate-data.ts, which reads ${DATA_ENV.url} and ${DATA_ENV.key} on the server. Its tables:`,
    );
    for (const table of context.tables)
      lines.push(
        `- ${table.name}: ${table.columns
          .map(
            (column) =>
              `${column.name} ${column.type}${column.required ? " required" : ""}${column.references === undefined ? "" : ` -> ${column.references}`}`,
          )
          .join(", ")}`,
      );
  }
  const owned = context.tables
    .filter((table) => table.ownedRows === true)
    .map((table) => table.name);
  if (owned.length > 0)
    lines.push(
      `Rows of ${owned.join(", ")} belong to the signed-in app user: read and write them with appAuth().forUser(sessionToken) so each user changes only their own rows (and, unless the table is public, sees only their own).`,
    );
  if (context.appUsers === true)
    lines.push(
      "Sign-in for the app's own users: appAuth({ clientIp }) in lib/delegate-data.ts has signUp, signIn, me and signOut with email and password; pass the visitor's address from the x-forwarded-for request header as clientIp so sign-in limits apply to each visitor, and keep the session token in an httpOnly cookie on the server.",
    );
  const buckets = context.buckets ?? [];
  if (buckets.length > 0)
    lines.push(
      `File storage through appStorage() in lib/delegate-data.ts, buckets: ${buckets
        .map(
          (bucket) =>
            `${bucket.name}${bucket.publicRead ? " (public read)" : ""}${bucket.ownedFiles ? " (files owned by the signed-in user)" : ""}`,
        )
        .join(", ")}.`,
    );
  const names = context.integrations.flatMap((integration) => integration.envNames);
  if (names.length > 0)
    lines.push(
      `Connected integrations; read their keys on the server only, by these exact environment variable names: ${names.join(", ")}.`,
    );
  return lines.join("\n");
}
