import {
  APP_SERVICE_LIMITS,
  AppSignupModeSchema,
  createAppServicesStore,
  createDbProjectDataStore,
  runProjectQuery,
  type ProjectDataStore,
} from "@delegate/db/studio-data";
import {
  CsvUploadSchema,
  DATA_ENV,
  DataQueryRequestSchema,
  DataKeyAccessSchema,
  DataKeyTablesSchema,
  DataColumnSchema,
  DataTableNameSchema,
  parseDataQuery,
  PROJECT_DATA_LIMITS,
  STUDIO_QUOTAS,
  type DataColumn,
  type DataRow,
  type DataValue,
  type QuotaStore,
} from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../../api";
import type { AppDatabase } from "../../db";
import { boxFromEnvironment } from "../../webhooks/runtime";
import type { SecretBox } from "../../secrets";
import { parseCsv } from "../csv";
import { guardStudio, requestOrigin, studioSession } from "../http";
import { studioQuotas } from "../store";
import { appRefusal, fileResponse, readUpload, uploadLimit } from "./app-api";
import { emitDataChange, keepAfterResponse, type KeepAlive } from "./events";
import { projectExport, rowsToCsv } from "./export";
import { dataError, NO_STORE, readBody, refusalResponse } from "./http";
import { newDataKey } from "./keys";
import { dataApiUrl, sealSecrets, secretContext } from "./secrets";

type Env = Record<string, string | undefined>;

export interface OwnerDataParts {
  box: () => SecretBox | null;
  quotas: (app: AppDatabase) => QuotaStore;
  keepAlive: KeepAlive;
}

export const OWNER_DATA_PARTS: OwnerDataParts = {
  box: boxFromEnvironment,
  quotas: studioQuotas,
  keepAlive: keepAfterResponse,
};

const MAX_JSON_BYTES = 262_144;

const CreateTableSchema = z.strictObject({
  name: DataTableNameSchema,
  columns: z.array(z.unknown()).max(PROJECT_DATA_LIMITS.columns).default([]),
  publicRead: z.boolean().optional(),
});

const UpdateTableSchema = z
  .strictObject({
    name: DataTableNameSchema.optional(),
    publicRead: z.boolean().optional(),
    publicInsert: z.boolean().optional(),
    ownedRows: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.publicRead !== undefined ||
      value.publicInsert !== undefined ||
      value.ownedRows !== undefined,
    { error: "Change the name, a public setting or row ownership" },
  );
const UserChangeSchema = z.strictObject({ disabled: z.boolean() });
const SignupsSchema = z.strictObject({ signups: AppSignupModeSchema });
const InviteSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ error: "Enter a valid email address" })),
});
const BucketSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/, {
    error: "Use lowercase letters, digits, _ and -, starting with a letter (48 at most)",
  }),
  publicRead: z.boolean().default(false),
  ownedFiles: z.boolean().default(false),
});
const BucketChangeSchema = z.strictObject({
  publicRead: z.boolean().optional(),
  ownedFiles: z.boolean().optional(),
});

const RowBodySchema = z.strictObject({ row: z.record(z.string(), z.unknown()) });
const ImportSchema = CsvUploadSchema;
const CreateKeySchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  saveForBuilds: z.boolean().default(true),
  access: DataKeyAccessSchema.default("read_write"),
  tables: DataKeyTablesSchema.nullable().default(null),
});

function snakeName(label: string): string {
  const name = label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part !== "")
    .join("_")
    .slice(0, 48);
  const safe = /^[a-z]/.test(name) ? name : `col_${name}`.slice(0, 48);
  return ["id", "created_at", "updated_at", "owner_id"].includes(safe) ? `${safe}_value` : safe;
}

function coerceCell(column: DataColumn, cell: string | number | boolean | null): DataValue {
  if (cell === null || cell === "") return null;
  const text = String(cell);
  switch (column.type) {
    case "text":
    case "datetime":
    case "reference":
      return text;
    case "number":
    case "integer":
      return typeof cell === "number" ? cell : Number.isFinite(Number(text)) ? Number(text) : text;
    case "boolean":
      if (typeof cell === "boolean") return cell;
      return /^(true|yes|1)$/i.test(text) ? true : /^(false|no|0)$/i.test(text) ? false : text;
    case "json":
      try {
        return JSON.parse(text) as DataValue;
      } catch {
        return text;
      }
  }
}

const CSV_TYPES: Readonly<Record<string, DataColumn["type"]>> = {
  text: "text",
  number: "number",
  boolean: "boolean",
  date: "datetime",
};

async function buildsKeyPrefix(
  store: ProjectDataStore,
  box: SecretBox | null,
  projectId: string,
): Promise<string | null> {
  if (box === null) return null;
  const sealed = (await store.sealedSecrets(projectId)).find(
    (secret) => secret.name === DATA_ENV.key,
  );
  if (sealed === undefined) return null;
  try {
    const value = box.open(sealed.ciphertext, secretContext(projectId, DATA_ENV.key));
    return /^dpd_[A-Za-z0-9_-]{8}(?=_)/.exec(value)?.[0] ?? null;
  } catch {
    return null;
  }
}

async function exportAll(store: ProjectDataStore, projectId: string, table: string) {
  const rows: DataRow[] = [];
  for (let offset = 0; offset < PROJECT_DATA_LIMITS.rows; offset += PROJECT_DATA_LIMITS.pageMax) {
    const page = await store.listRows(projectId, table, {
      filters: [],
      sort: { column: "created_at", desc: false },
      limit: PROJECT_DATA_LIMITS.pageMax,
      offset,
    });
    if (!page.ok) return page;
    rows.push(...page.value.rows);
    if (page.value.rows.length < PROJECT_DATA_LIMITS.pageMax) break;
  }
  const { columns } = await store.table(projectId, table);
  return { ok: true as const, value: { rows, columns } };
}

export async function serveProjectData(
  request: Request,
  projectId: string,
  path: readonly string[],
  deps: ApiDeps,
  env: Env = process.env,
  parts: OwnerDataParts = OWNER_DATA_PARTS,
): Promise<Response> {
  const off = guardStudio(env, "projectData");
  if (off !== null) return off;
  if (!z.uuid().safeParse(projectId).success)
    return dataError(404, "not_found", "There is no such project.");
  const method = request.method.toUpperCase();
  const auth = await studioSession(request, deps, { write: method !== "GET" });
  if (auth instanceof Response) return auth;
  const headers = { ...NO_STORE, ...auth.headers };
  const limited = await parts.quotas(auth.app).take({
    scope: "data.owner.minute",
    subject: auth.session.userId,
    limit: STUDIO_QUOTAS["data.owner.minute"].limit,
    windowSeconds: 60,
  });
  if (!limited.allowed)
    return dataError(429, "rate_limited", "Too many changes in a minute; wait a moment.", {
      headers: { ...headers, "Retry-After": "60" },
    });
  const store = createDbProjectDataStore(auth.app.db, { userId: auth.session.userId });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
  const changed = (tableName: string, op: "insert" | "update" | "delete", row: DataRow) => {
    parts.keepAlive(emitDataChange(projectId, tableName, op, row));
  };
  const [first, second, third] = path;

  if (first === undefined) {
    if (method === "GET") {
      const [usage, tables, keys] = [
        await store.usage(projectId),
        await store.listTables(projectId),
        await store.listKeys(projectId),
      ];
      if (usage === null || tables === null || keys === null)
        return dataError(404, "not_found", "There is no such project.", { headers });
      return json({
        usage,
        tables,
        keys,
        expiresAt: await store.expiresAt(projectId),
        buildsKeyPrefix: await buildsKeyPrefix(store, parts.box(), projectId),
        dataUrl: dataApiUrl(requestOrigin(request), projectId),
        encryption: parts.box() !== null,
        limits: PROJECT_DATA_LIMITS,
      });
    }
    if (method === "POST") {
      const body = await readBody(request, CreateTableSchema, MAX_JSON_BYTES, headers);
      if (!body.ok) return body.response;
      const columns = z.array(DataColumnSchema).safeParse(body.value.columns);
      if (!columns.success)
        return dataError(400, "invalid", "A column is not valid.", {
          issues: columns.error.issues
            .slice(0, 6)
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`),
          headers,
        });
      const created = await store.createTable(projectId, {
        name: body.value.name,
        columns: columns.data,
        ...(body.value.publicRead === undefined ? {} : { publicRead: body.value.publicRead }),
      });
      return created.ok ? json({ table: created.value }, 201) : refusalResponse(created, headers);
    }
    return dataError(405, "method_not_allowed", "Use GET or POST.", { headers });
  }

  if (first === "_query" && second === undefined && method === "POST") {
    const body = await readBody(request, DataQueryRequestSchema, 16_384, headers);
    if (!body.ok) return body.response;
    const rule = STUDIO_QUOTAS["data.query.minute"];
    const allowance = await parts.quotas(auth.app).take({
      scope: "data.query.minute",
      subject: auth.session.userId,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
    });
    if (!allowance.allowed)
      return dataError(429, "rate_limited", "Busy right now; run the query again in a minute.", {
        headers: { ...headers, "Retry-After": "60" },
      });
    const outcome = await runProjectQuery(
      auth.app.db,
      { userId: auth.session.userId },
      projectId,
      body.value.sql,
    );
    if (outcome.ok) return json(outcome.result);
    if (outcome.reason === "not_found")
      return dataError(404, "not_found", outcome.message, { headers });
    if (outcome.reason === "invalid")
      return dataError(400, "invalid_request", outcome.message, { headers });
    return dataError(
      422,
      outcome.reason === "timeout" ? "query_timeout" : "query_failed",
      outcome.message,
      { headers },
    );
  }

  if (first === "_export" && second === undefined && method === "GET") {
    const ref = await store.project(projectId);
    if (ref === null) return dataError(404, "not_found", "There is no such project.", { headers });
    const rule = STUDIO_QUOTAS["export.workspace.hour"];
    const allowance = await parts.quotas(auth.app).take({
      scope: "export.workspace.hour",
      subject: ref.workspaceId,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
    });
    if (!allowance.allowed)
      return dataError(429, "rate_limited", "Busy right now; try the download again later.", {
        headers: { ...headers, "Retry-After": "600" },
      });
    const services = createAppServicesStore(auth.app.db, { userId: auth.session.userId });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(
      projectExport(store, services, projectId, {
        users: isStudioEnabled(env, "appUsers"),
        files: isStudioEnabled(env, "appStorage"),
      }),
      {
        status: 200,
        headers: {
          ...headers,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="project-data-${day}.zip"`,
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }

  if (first === "_keys") {
    if (method === "POST" && second === undefined) {
      const body = await readBody(request, CreateKeySchema, 4_096, headers);
      if (!body.ok) return body.response;
      const existing = new Set(((await store.listTables(projectId)) ?? []).map((t) => t.name));
      const unknown = (body.value.tables ?? []).filter((name) => !existing.has(name));
      if (unknown.length > 0)
        return dataError(400, "invalid", `There is no table ${unknown.join(", ")}.`, { headers });
      const fresh = newDataKey();
      const created = await store.createKey(projectId, {
        name: body.value.name,
        prefix: fresh.prefix,
        keyHash: fresh.keyHash,
        access: body.value.access,
        tables: body.value.tables,
      });
      if (!created.ok) return refusalResponse(created, headers);
      const box = parts.box();
      const dataUrl = dataApiUrl(requestOrigin(request), projectId);
      let savedForBuilds = false;
      if (body.value.saveForBuilds && box !== null) {
        const saved = await store.putSecrets(
          projectId,
          sealSecrets(box, projectId, { [DATA_ENV.key]: fresh.key, [DATA_ENV.url]: dataUrl }, null),
        );
        savedForBuilds = saved.ok;
      }
      return json({ key: created.value, secret: fresh.key, dataUrl, savedForBuilds }, 201);
    }
    if (method === "DELETE" && second !== undefined) {
      const target = (await store.listKeys(projectId))?.find((entry) => entry.id === second);
      const saved = await buildsKeyPrefix(store, parts.box(), projectId);
      const revoked = await store.revokeKey(projectId, second);
      if (!revoked.ok) return refusalResponse(revoked, headers);
      let removedFromBuilds = false;
      if (saved !== null && saved === target?.prefix) {
        const removed = await store.deleteSecrets(projectId, [DATA_ENV.key]);
        removedFromBuilds = removed.ok && removed.value.includes(DATA_ENV.key);
      }
      return json({ revoked: second, removedFromBuilds });
    }
    return dataError(
      405,
      "method_not_allowed",
      "Create a key with POST or revoke one with DELETE.",
      { headers },
    );
  }

  if (first === "_users" || first === "_buckets") {
    const services = createAppServicesStore(auth.app.db, { userId: auth.session.userId });
    const ref = await store.project(projectId);
    if (ref === null) return dataError(404, "not_found", "There is no such project.", { headers });
    if (first === "_users") {
      if (!isStudioEnabled(env, "appUsers"))
        return dataError(404, "not_available", "App users are not available here.", { headers });
      if (method === "GET" && second === undefined) {
        const integrations = (await store.listIntegrations(projectId)) ?? [];
        const resend = integrations.find((entry) => entry.kind === "resend");
        return json({
          users: await services.listUsers(projectId),
          resetAvailable:
            resend?.envNames.includes("RESEND_API_KEY") === true &&
            resend.envNames.includes("RESEND_FROM"),
          signups: await services.signupMode(projectId),
          invites: await services.listInvites(projectId),
          expiresAt: await store.expiresAt(projectId),
          limits: { users: APP_SERVICE_LIMITS.users, invites: APP_SERVICE_LIMITS.invites },
        });
      }
      if (method === "PATCH" && second === undefined) {
        const body = await readBody(request, SignupsSchema, 1_024, headers);
        if (!body.ok) return body.response;
        const ensured = await store.ensure(projectId);
        if (!ensured.ok) return refusalResponse(ensured, headers);
        const changed = await services.setSignupMode(ensured.value, body.value.signups);
        return changed.ok ? json({ signups: changed.value }) : appRefusal(changed, headers);
      }
      if (second === "_invites") {
        if (method === "POST" && third === undefined) {
          const body = await readBody(request, InviteSchema, 1_024, headers);
          if (!body.ok) return body.response;
          const ensured = await store.ensure(projectId);
          if (!ensured.ok) return refusalResponse(ensured, headers);
          const invited = await services.invite(ensured.value, body.value.email);
          return invited.ok ? json({ invite: invited.value }, 201) : appRefusal(invited, headers);
        }
        const email = InviteSchema.shape.email.safeParse(third ?? "");
        if (method === "DELETE" && email.success) {
          const removed = await services.removeInvite(projectId, email.data);
          return removed.ok ? json({ deleted: removed.value }) : appRefusal(removed, headers);
        }
        return dataError(404, "not_found", "There is no such invite.", { headers });
      }
      if (
        second !== undefined &&
        third === "signout" &&
        method === "POST" &&
        z.uuid().safeParse(second).success
      ) {
        const ended = await services.endAllSessions(projectId, second);
        return ended.ok ? json({ ended: ended.value }) : appRefusal(ended, headers);
      }
      if (second !== undefined && z.uuid().safeParse(second).success) {
        if (method === "PATCH") {
          const body = await readBody(request, UserChangeSchema, 1_024, headers);
          if (!body.ok) return body.response;
          const changed = await services.setDisabled(projectId, second, body.value.disabled);
          return changed.ok ? json({ user: changed.value }) : appRefusal(changed, headers);
        }
        if (method === "DELETE") {
          const deleted = await services.deleteUser(projectId, second);
          return deleted.ok ? json({ deleted: deleted.value }) : appRefusal(deleted, headers);
        }
      }
      return dataError(404, "not_found", "There is no such user resource.", { headers });
    }
    if (!isStudioEnabled(env, "appStorage"))
      return dataError(404, "not_available", "File storage is not available here.", { headers });
    if (second === undefined) {
      if (method === "GET")
        return json({
          buckets: await services.listBuckets(projectId),
          usage: { ...(await services.usage(projectId)), fileLimit: uploadLimit(env) },
          expiresAt: await store.expiresAt(projectId),
          publicBase: `${dataApiUrl(requestOrigin(request), projectId)}/storage`,
        });
      if (method === "POST") {
        const body = await readBody(request, BucketSchema, 1_024, headers);
        if (!body.ok) return body.response;
        const ensured = await store.ensure(projectId);
        if (!ensured.ok) return refusalResponse(ensured, headers);
        const created = await services.createBucket(ensured.value, body.value);
        return created.ok ? json({ bucket: created.value }, 201) : appRefusal(created, headers);
      }
      return dataError(405, "method_not_allowed", "Use GET or POST.", { headers });
    }
    const files = path[2];
    const fileId = path[3];
    if (files === undefined) {
      if (method === "PATCH") {
        const body = await readBody(request, BucketChangeSchema, 1_024, headers);
        if (!body.ok) return body.response;
        const changed = await services.updateBucket(projectId, second, body.value);
        return changed.ok ? json({ bucket: changed.value }) : appRefusal(changed, headers);
      }
      if (method === "DELETE") {
        const deleted = await services.deleteBucket(projectId, second);
        return deleted.ok ? json({ deleted: deleted.value }) : appRefusal(deleted, headers);
      }
      return dataError(405, "method_not_allowed", "Use PATCH or DELETE.", { headers });
    }
    if (files !== "files")
      return dataError(404, "not_found", "There is no such resource.", { headers });
    if (fileId === undefined && method === "GET") {
      const listed = await services.listFiles(projectId, second);
      return listed.ok ? json({ files: listed.value }) : appRefusal(listed, headers);
    }
    if (fileId === undefined && method === "POST") {
      const upload = await readUpload(request, uploadLimit(env));
      if (!upload.ok)
        return dataError(
          upload.status,
          upload.status === 413 ? "too_large" : "invalid_request",
          upload.message,
          {
            headers,
          },
        );
      const stored = await services.putFile(ref, second, {
        name: upload.name,
        contentType: upload.contentType,
        content: upload.content,
        sha256: upload.sha256,
        owner: null,
      });
      return stored.ok ? json({ file: stored.value }, 201) : appRefusal(stored, headers);
    }
    if (fileId !== undefined && method === "GET") {
      const file = await services.getFile(projectId, second, fileId);
      return file.ok ? fileResponse(file.value, headers, false) : appRefusal(file, headers);
    }
    if (fileId !== undefined && method === "DELETE") {
      const deleted = await services.deleteFile(projectId, second, fileId);
      return deleted.ok ? json({ deleted: deleted.value }) : appRefusal(deleted, headers);
    }
    return dataError(405, "method_not_allowed", "Use GET, POST or DELETE.", { headers });
  }

  const name = DataTableNameSchema.safeParse(first);
  if (!name.success) return dataError(404, "not_found", "There is no such table.", { headers });
  const table = name.data;

  if (second === undefined) {
    if (method === "PATCH") {
      const body = await readBody(request, UpdateTableSchema, 4_096, headers);
      if (!body.ok) return body.response;
      const updated = await store.updateTable(projectId, table, {
        ...(body.value.name === undefined ? {} : { name: body.value.name }),
        ...(body.value.publicRead === undefined ? {} : { publicRead: body.value.publicRead }),
        ...(body.value.publicInsert === undefined ? {} : { publicInsert: body.value.publicInsert }),
        ...(body.value.ownedRows === undefined ? {} : { ownedRows: body.value.ownedRows }),
      });
      return updated.ok ? json({ table: updated.value }) : refusalResponse(updated, headers);
    }
    if (method === "DELETE") {
      const deleted = await store.deleteTable(projectId, table);
      return deleted.ok ? json({ deleted: table }) : refusalResponse(deleted, headers);
    }
    return dataError(405, "method_not_allowed", "Use PATCH or DELETE.", { headers });
  }

  if (second === "columns") {
    if (method === "POST" && third === undefined) {
      const body = await readBody(request, z.unknown(), 8_192, headers);
      if (!body.ok) return body.response;
      const column = DataColumnSchema.safeParse(body.value);
      if (!column.success)
        return dataError(400, "invalid", "The column is not valid.", {
          issues: column.error.issues
            .slice(0, 6)
            .map((issue) => `${issue.path.join(".") || "column"}: ${issue.message}`),
          headers,
        });
      const added = await store.addColumn(projectId, table, column.data);
      return added.ok ? json({ columns: added.value }, 201) : refusalResponse(added, headers);
    }
    if (third === undefined)
      return dataError(405, "method_not_allowed", "Add a column with POST.", { headers });
    if (method === "PATCH") {
      const body = await readBody(request, z.unknown(), 8_192, headers);
      if (!body.ok) return body.response;
      const column = DataColumnSchema.safeParse(body.value);
      if (!column.success)
        return dataError(400, "invalid", "The column is not valid.", {
          issues: column.error.issues
            .slice(0, 6)
            .map((issue) => `${issue.path.join(".") || "column"}: ${issue.message}`),
          headers,
        });
      const updated = await store.updateColumn(projectId, table, third, column.data);
      return updated.ok ? json({ columns: updated.value }) : refusalResponse(updated, headers);
    }
    if (method === "DELETE") {
      const removed = await store.removeColumn(projectId, table, third);
      return removed.ok ? json({ columns: removed.value }) : refusalResponse(removed, headers);
    }
    return dataError(405, "method_not_allowed", "Use PATCH or DELETE.", { headers });
  }

  if (second === "rows") {
    if (method === "GET" && third === undefined) {
      const current = await store.table(projectId, table).catch(() => null);
      if (current === null)
        return dataError(404, "not_found", "There is no such table.", { headers });
      const query = parseDataQuery(current.columns, new URL(request.url).searchParams);
      if (!query.ok)
        return dataError(400, "invalid_request", "The query is not valid.", {
          issues: query.issues,
          headers,
        });
      const page = await store.listRows(projectId, table, query.query);
      return page.ok
        ? json({ ...page.value, limit: query.query.limit, offset: query.query.offset })
        : refusalResponse(page, headers);
    }
    if (method === "POST" && third === undefined) {
      const body = await readBody(request, RowBodySchema, MAX_JSON_BYTES, headers);
      if (!body.ok) return body.response;
      const inserted = await store.insertRows(projectId, table, [body.value.row]);
      if (!inserted.ok) return refusalResponse(inserted, headers);
      for (const row of inserted.value.rows) changed(table, "insert", row);
      return json({ row: inserted.value.rows[0] }, 201);
    }
    if (third === undefined)
      return dataError(405, "method_not_allowed", "Use GET or POST.", { headers });
    if (method === "PATCH") {
      const body = await readBody(request, RowBodySchema, MAX_JSON_BYTES, headers);
      if (!body.ok) return body.response;
      const updated = await store.updateRow(projectId, table, third, body.value.row);
      if (!updated.ok) return refusalResponse(updated, headers);
      changed(table, "update", updated.value.row);
      return json({ row: updated.value.row });
    }
    if (method === "DELETE") {
      const deleted = await store.deleteRow(projectId, table, third);
      if (!deleted.ok) return refusalResponse(deleted, headers);
      changed(table, "delete", deleted.value.row);
      return json({ row: deleted.value.row });
    }
    return dataError(405, "method_not_allowed", "Use PATCH or DELETE.", { headers });
  }

  if (second === "import" && method === "POST") {
    const body = await readBody(request, ImportSchema, PROJECT_DATA_LIMITS.rowBytes * 8, headers);
    if (!body.ok) return body.response;
    const parsed = parseCsv(body.value.name, body.value.text);
    if (!parsed.ok) return dataError(400, "invalid", parsed.message, { headers });
    const current = await store.table(projectId, table).catch(() => null);
    if (current === null)
      return dataError(404, "not_found", "There is no such table.", { headers });
    const csvColumns = parsed.value.table.columns.map((column) => ({
      ...column,
      name: snakeName(column.label),
    }));
    let columns = current.columns;
    if (columns.length === 0) {
      for (const column of csvColumns) {
        const added = await store.addColumn(projectId, table, {
          name: column.name,
          type: CSV_TYPES[column.type] ?? "text",
        });
        if (!added.ok) return refusalResponse(added, headers);
        columns = added.value;
      }
    }
    const byName = new Map(columns.map((column) => [column.name, column]));
    const mapped = csvColumns.map((column) => byName.get(column.name) ?? null);
    if (mapped.every((column) => column === null))
      return dataError(
        400,
        "invalid",
        `None of the CSV columns match this table. Its columns are ${columns.map((column) => column.name).join(", ")}.`,
        { headers },
      );
    const rows = parsed.value.table.rows.slice(0, PROJECT_DATA_LIMITS.importRows).map((cells) => {
      const row: Record<string, DataValue> = {};
      cells.forEach((cell, index) => {
        const column = mapped[index];
        if (column !== null && column !== undefined) row[column.name] = coerceCell(column, cell);
      });
      return row;
    });
    const inserted = await store.insertRows(projectId, table, rows);
    if (!inserted.ok) return refusalResponse(inserted, headers);
    for (const row of inserted.value.rows) changed(table, "insert", row);
    return json(
      {
        imported: inserted.value.rows.length,
        skippedColumns: csvColumns
          .filter((_, index) => mapped[index] === null)
          .map((column) => column.label),
      },
      201,
    );
  }

  if (second === "export" && method === "GET") {
    const exported = await exportAll(store, projectId, table).catch(() => null);
    if (exported === null)
      return dataError(404, "not_found", "There is no such table.", { headers });
    if (!exported.ok) return refusalResponse(exported, headers);
    return new Response(rowsToCsv(exported.value.columns, exported.value.rows), {
      status: 200,
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${table}.csv"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return dataError(404, "not_found", "There is no such data resource.", { headers });
}
