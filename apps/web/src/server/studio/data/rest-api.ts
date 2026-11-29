import {
  createDbProjectDataStore,
  createPublicDataReader,
  projectDataOrigins,
  resolveDataKey,
  type ResolvedDataKey,
} from "@delegate/db/studio-data";
import {
  DataTableNameSchema,
  parseDataQuery,
  STUDIO_QUOTAS,
  quotaAddress,
  type QuotaStore,
} from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import { clientIp } from "../../api";
import type { AppDatabase } from "../../db";
import { studioPublicOrigin } from "../public-origin";
import { requestOrigin } from "../http";
import { studioQuotas } from "../store";
import { emitDataChange } from "./events";
import { dataError, readBody, refusalResponse } from "./http";
import { bearerKey, dataKeyLookup } from "./keys";

type Env = Record<string, string | undefined>;

export interface DataApiDeps {
  app: () => Promise<AppDatabase>;
  quotas?: (app: AppDatabase) => QuotaStore;
  resolveKey?: (
    app: AppDatabase,
    prefix: string,
    keyHash: string,
  ) => Promise<ResolvedDataKey | null>;
}

const MAX_BODY_BYTES = 262_144;
const MAX_BATCH = 100;
const BASE_HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const InsertSchema = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_BATCH),
]);
const PatchSchema = z.record(z.string(), z.unknown());

export async function allowedDataOrigins(
  app: AppDatabase,
  projectId: string,
  request: Request,
  env: Env,
): Promise<Set<string>> {
  const origins = new Set(await projectDataOrigins(app.db, projectId));
  const published = studioPublicOrigin(requestOrigin(request), env);
  if (published.enabled) origins.add(published.origin);
  return origins;
}

function corsHeaders(origin: string | null, allowed: ReadonlySet<string>): Record<string, string> {
  if (origin === null || !allowed.has(origin)) return { Vary: "Origin" };
  return {
    Vary: "Origin",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
  };
}

export async function serveDataApi(
  request: Request,
  path: readonly string[],
  deps: DataApiDeps,
  env: Env = process.env,
): Promise<Response> {
  if (!isStudioEnabled(env, "projectData"))
    return dataError(404, "not_available", "The project database is not available here.");
  const [projectId, tableRaw, rowId, ...rest] = path;
  if (projectId === undefined || !z.uuid().safeParse(projectId).success || rest.length > 0)
    return dataError(404, "not_found", "There is no such project.");
  const app = await deps.app();
  const origin = request.headers.get("origin");
  const allowed = await allowedDataOrigins(app, projectId, request, env);
  const cors = corsHeaders(origin, allowed);
  const headers = { ...BASE_HEADERS, ...cors };
  if (origin !== null && !allowed.has(origin))
    return dataError(
      403,
      "forbidden_origin",
      "This origin is not one of the project's published sites.",
      { headers },
    );
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers });
  const table = DataTableNameSchema.safeParse(tableRaw);
  if (!table.success)
    return dataError(404, "not_found", "Name a table: /api/data/v1/{project}/{table}.", {
      headers,
    });
  const quotas = (deps.quotas ?? studioQuotas)(app);
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

  const presented = bearerKey(request);
  if (presented === null) {
    if (method !== "GET")
      return dataError(
        401,
        "unauthorized",
        "Writes need the project's data key as a Bearer token.",
        { headers },
      );
    const limited = await quotas.take({
      scope: "data.public.minute",
      subject: quotaAddress(clientIp(request)),
      limit: STUDIO_QUOTAS["data.public.minute"].limit,
      windowSeconds: 60,
    });
    if (!limited.allowed)
      return dataError(429, "rate_limited", "Too many requests; wait a minute.", {
        headers: { ...headers, "Retry-After": "60" },
      });
    const reader = createPublicDataReader(app.db);
    const stored = await reader.table(projectId, table.data);
    if (stored === null)
      return dataError(
        401,
        "unauthorized",
        "This table is not public; send the project's data key as a Bearer token.",
        { headers },
      );
    if (rowId !== undefined) {
      const row = await reader.getRow(stored, rowId);
      return row === null
        ? dataError(404, "not_found", "There is no such row.", { headers })
        : json({ row });
    }
    const query = parseDataQuery(stored.columns, new URL(request.url).searchParams);
    if (!query.ok)
      return dataError(400, "invalid_request", "The query is not valid.", {
        issues: query.issues,
        headers,
      });
    const page = await reader.listRows(stored, query.query);
    return json({ ...page, limit: query.query.limit, offset: query.query.offset });
  }

  const lookup = dataKeyLookup(presented);
  const key =
    lookup === null
      ? null
      : await (deps.resolveKey ?? ((a, p, h) => resolveDataKey(a.db, p, h)))(
          app,
          lookup.prefix,
          lookup.keyHash,
        );
  if (key === null)
    return dataError(401, "unauthorized", "The data key is missing, wrong or revoked.", {
      headers: { ...headers, "WWW-Authenticate": 'Bearer realm="delegate-data"' },
    });
  if (key.projectId !== projectId)
    return dataError(403, "forbidden", "This key belongs to another project.", { headers });
  const limited = await quotas.take({
    scope: "data.key.minute",
    subject: key.keyId,
    limit: STUDIO_QUOTAS["data.key.minute"].limit,
    windowSeconds: 60,
  });
  if (!limited.allowed)
    return dataError(429, "rate_limited", "Too many requests for this key; wait a minute.", {
      headers: { ...headers, "Retry-After": "60" },
    });
  const store = createDbProjectDataStore(app.db, { userId: key.userId });

  if (method === "GET") {
    if (rowId !== undefined) {
      const row = await store.getRow(projectId, table.data, rowId);
      return row.ok ? json({ row: row.value }) : refusalResponse(row, headers);
    }
    const stored = await store.table(projectId, table.data).catch(() => null);
    if (stored === null) return dataError(404, "not_found", "There is no such table.", { headers });
    const query = parseDataQuery(stored.columns, new URL(request.url).searchParams);
    if (!query.ok)
      return dataError(400, "invalid_request", "The query is not valid.", {
        issues: query.issues,
        headers,
      });
    const page = await store.listRows(projectId, table.data, query.query);
    return page.ok
      ? json({ ...page.value, limit: query.query.limit, offset: query.query.offset })
      : refusalResponse(page, headers);
  }
  if (method === "POST" && rowId === undefined) {
    const body = await readBody(request, InsertSchema, MAX_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const many = Array.isArray(body.value);
    const inserted = await store.insertRows(
      projectId,
      table.data,
      Array.isArray(body.value) ? body.value : [body.value],
    );
    if (!inserted.ok) return refusalResponse(inserted, headers);
    for (const row of inserted.value.rows) emitDataChange(projectId, table.data, "insert", row);
    return json(many ? { rows: inserted.value.rows } : { row: inserted.value.rows[0] }, 201);
  }
  if (method === "PATCH" && rowId !== undefined) {
    const body = await readBody(request, PatchSchema, MAX_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const updated = await store.updateRow(projectId, table.data, rowId, body.value);
    if (!updated.ok) return refusalResponse(updated, headers);
    emitDataChange(projectId, table.data, "update", updated.value.row);
    return json({ row: updated.value.row });
  }
  if (method === "DELETE" && rowId !== undefined) {
    const deleted = await store.deleteRow(projectId, table.data, rowId);
    if (!deleted.ok) return refusalResponse(deleted, headers);
    emitDataChange(projectId, table.data, "delete", deleted.value.row);
    return json({ row: deleted.value.row });
  }
  return dataError(
    405,
    "method_not_allowed",
    "Use GET, POST on a table, or GET, PATCH, DELETE on a row.",
    { headers },
  );
}
