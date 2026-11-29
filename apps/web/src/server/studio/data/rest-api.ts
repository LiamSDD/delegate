import {
  createDbProjectDataStore,
  createPublicDataReader,
  projectDataOrigins,
  resolveAppActor,
  resolveDataKey,
  type AppSession,
  type ResolvedDataKey,
} from "@delegate/db/studio-data";
import {
  DataTableNameSchema,
  parseDataQuery,
  retryAfterSeconds,
  STUDIO_QUOTAS,
  type DataRow,
  type QuotaStore,
} from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../../db";
import type { SecretBox } from "../../secrets";
import { boxFromEnvironment } from "../../webhooks/runtime";
import { requestOrigin, studioClientAddress } from "../http";
import { studioPublicOrigin } from "../public-origin";
import { studioQuotas } from "../store";
import { resolveSessionToken, serveAppAuth, serveAppStorage, type AppApiContext } from "./app-api";
import { emitDataChange, type KeepAlive } from "./events";
import { dataError, readBody, refusalResponse } from "./http";
import { DEFAULT_INTEGRATION_PARTS, type IntegrationParts } from "./integrations";
import { bearerKey, dataKeyLookup } from "./keys";
import { APP_SESSION_PREFIX } from "./passwords";

type Env = Record<string, string | undefined>;

export interface DataApiDeps {
  app: () => Promise<AppDatabase>;
  quotas?: (app: AppDatabase) => QuotaStore;
  resolveKey?: (
    app: AppDatabase,
    prefix: string,
    keyHash: string,
  ) => Promise<ResolvedDataKey | null>;
  box?: () => SecretBox | null;
  outbound?: Pick<IntegrationParts, "fetch" | "resolveDns">;
  keepAlive?: KeepAlive;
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

function publicRow(row: DataRow): DataRow {
  return Object.fromEntries(Object.entries(row).filter(([name]) => name !== "owner_id")) as DataRow;
}

type Caller =
  | { kind: "public" }
  | { kind: "key"; key: ResolvedDataKey }
  | { kind: "session"; session: AppSession };

export async function serveDataApi(
  request: Request,
  path: readonly string[],
  deps: DataApiDeps,
  env: Env = process.env,
): Promise<Response> {
  if (!isStudioEnabled(env, "projectData"))
    return dataError(404, "not_available", "The project database is not available here.");
  const [projectId, section, ...rest] = path;
  if (projectId === undefined || !z.uuid().safeParse(projectId).success)
    return dataError(404, "not_found", "There is no such project.");
  const app = await deps.app();
  const origin = request.headers.get("origin");
  const allowed = await allowedDataOrigins(app, projectId, request, env);
  const headers = { ...BASE_HEADERS, ...corsHeaders(origin, allowed) };
  if (origin !== null && !allowed.has(origin))
    return dataError(
      403,
      "forbidden_origin",
      "This origin is not one of the project's published sites.",
      { headers },
    );
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers });
  const quotas = (deps.quotas ?? studioQuotas)(app);
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

  const presented = bearerKey(request);
  let caller: Caller = { kind: "public" };
  if (presented?.startsWith(APP_SESSION_PREFIX) === true) {
    const session = await resolveSessionToken(app, projectId, presented);
    if (session === null)
      return dataError(401, "unauthorized", "The app user's session is missing, wrong or ended.", {
        headers,
      });
    caller = { kind: "session", session };
  } else if (presented !== null) {
    const lookup = dataKeyLookup(presented);
    const resolve =
      deps.resolveKey ??
      ((database: AppDatabase, prefix: string, hash: string) =>
        resolveDataKey(database.db, prefix, hash));
    const key = lookup === null ? null : await resolve(app, lookup.prefix, lookup.keyHash);
    if (key === null)
      return dataError(401, "unauthorized", "The data key is missing, wrong or revoked.", {
        headers: { ...headers, "WWW-Authenticate": 'Bearer realm="delegate-data"' },
      });
    if (key.projectId !== projectId)
      return dataError(403, "forbidden", "This key belongs to another project.", { headers });
    caller = { kind: "key", key };
  }

  const scope = caller.kind === "public" ? "data.public.minute" : "data.key.minute";
  const subject =
    caller.kind === "key"
      ? caller.key.keyId
      : caller.kind === "session"
        ? `session:${caller.session.sessionId}`
        : studioClientAddress(request);
  const limited = await quotas.takeAll([
    {
      scope,
      subject,
      limit: STUDIO_QUOTAS[scope].limit,
      windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
    },
    {
      scope: "data.project.day",
      subject: projectId,
      limit: STUDIO_QUOTAS["data.project.day"].limit,
      windowSeconds: STUDIO_QUOTAS["data.project.day"].windowSeconds,
    },
  ]);
  if (!limited.allowed) {
    const daily = limited.refused?.scope === "data.project.day";
    const retry =
      limited.refused === null ? 60 : Math.max(1, retryAfterSeconds(limited.refused, Date.now()));
    return dataError(
      429,
      "rate_limited",
      daily
        ? "This app's backend is busy; try again later."
        : "Busy right now; try again in a minute.",
      { headers: { ...headers, "Retry-After": String(daily ? retry : 60) } },
    );
  }

  if (caller.kind === "key" && section === "storage") {
    if (caller.key.tables !== null)
      return dataError(
        403,
        "forbidden",
        "This key is limited to some tables, so it cannot reach file storage.",
        { headers },
      );
    if (caller.key.access === "read" && method !== "GET")
      return dataError(403, "forbidden", "This key is read-only.", { headers });
  }

  if (section === "auth" || section === "storage") {
    const context: AppApiContext = {
      app,
      projectId,
      request,
      headers,
      quotas,
      env,
      allowedOrigins: allowed,
      key: caller.kind === "key" ? caller.key : null,
      session: caller.kind === "session" ? caller.session : null,
      box: deps.box ?? boxFromEnvironment,
      outbound: deps.outbound ?? DEFAULT_INTEGRATION_PARTS,
    };
    return section === "auth" ? serveAppAuth(context, rest) : serveAppStorage(context, rest);
  }

  const [rowId, ...extra] = rest;
  const table = DataTableNameSchema.safeParse(section);
  if (!table.success || extra.length > 0)
    return dataError(404, "not_found", "Name a table: /api/data/v1/{project}/{table}.", {
      headers,
    });
  const changed = (op: "insert" | "update" | "delete", row: DataRow) => {
    const dispatched = emitDataChange(projectId, table.data, op, row);
    deps.keepAlive?.(dispatched);
  };
  const publicInsert = async (): Promise<Response | null> => {
    if (method !== "POST" || rowId !== undefined) return null;
    const actor = await resolveAppActor(app.db, projectId);
    if (actor === null) return null;
    const store = createDbProjectDataStore(app.db, { userId: actor.actorId });
    const stored = await store.table(projectId, table.data).catch(() => null);
    if (stored?.publicInsert !== true) return null;
    const rule = STUDIO_QUOTAS["data.insert.ip.hour"];
    const allowance = await quotas.take({
      scope: "data.insert.ip.hour",
      subject: `${projectId}:${studioClientAddress(request)}`,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
    });
    if (!allowance.allowed)
      return dataError(429, "rate_limited", "Busy right now; try again later.", {
        headers: { ...headers, "Retry-After": "600" },
      });
    const body = await readBody(request, PatchSchema, MAX_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const inserted = await store.insertRows(projectId, table.data, [body.value], null);
    if (!inserted.ok) return refusalResponse(inserted, headers);
    const row = inserted.value.rows[0];
    if (row === undefined) return dataError(500, "invalid", "The row was not added.", { headers });
    changed("insert", row);
    return json({ row: { id: row.id, created_at: row.created_at } }, 201);
  };

  if (caller.kind === "key") {
    if (caller.key.tables !== null && !caller.key.tables.includes(table.data))
      return dataError(403, "forbidden", `This key does not cover the ${table.data} table.`, {
        headers,
      });
    if (caller.key.access === "read" && method !== "GET")
      return dataError(403, "forbidden", "This key is read-only.", { headers });
  }

  if (caller.kind === "public") {
    const added = await publicInsert();
    if (added !== null) return added;
    if (method !== "GET")
      return dataError(
        401,
        "unauthorized",
        "Writes need the project's data key or an app user's session as a Bearer token.",
        { headers },
      );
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
        : json({ row: publicRow(row) });
    }
    const query = parseDataQuery(stored.columns, new URL(request.url).searchParams);
    if (!query.ok)
      return dataError(400, "invalid_request", "The query is not valid.", {
        issues: query.issues,
        headers,
      });
    const page = await reader.listRows(stored, query.query);
    return json({
      ...page,
      rows: page.rows.map(publicRow),
      limit: query.query.limit,
      offset: query.query.offset,
    });
  }

  const actorId = caller.kind === "key" ? caller.key.userId : caller.session.actorId;
  const store = createDbProjectDataStore(app.db, { userId: actorId });
  const stored = await store.table(projectId, table.data).catch(() => null);
  if (stored === null) return dataError(404, "not_found", "There is no such table.", { headers });
  let owner: string | null = null;
  if (caller.kind === "session") {
    if (!stored.ownedRows) {
      const added = await publicInsert();
      if (added !== null) return added;
      if (method === "GET" && stored.publicRead) {
        const reader = createPublicDataReader(app.db);
        const visible = await reader.table(projectId, table.data);
        if (visible !== null) {
          if (rowId !== undefined) {
            const row = await reader.getRow(visible, rowId);
            return row === null
              ? dataError(404, "not_found", "There is no such row.", { headers })
              : json({ row: publicRow(row) });
          }
          const query = parseDataQuery(visible.columns, new URL(request.url).searchParams);
          if (!query.ok)
            return dataError(400, "invalid_request", "The query is not valid.", {
              issues: query.issues,
              headers,
            });
          const page = await reader.listRows(visible, query.query);
          return json({
            ...page,
            rows: page.rows.map(publicRow),
            limit: query.query.limit,
            offset: query.query.offset,
          });
        }
      }
      return dataError(
        403,
        "forbidden",
        "This table does not belong to app users; use the project's data key.",
        { headers },
      );
    }
    owner = caller.session.userId;
    if (method === "GET" && stored.publicRead) {
      const self = caller.session.userId;
      const visible = (row: DataRow) => (row.owner_id === self ? row : publicRow(row));
      if (rowId !== undefined) {
        const row = await store.getRow(projectId, table.data, rowId);
        return row.ok ? json({ row: visible(row.value) }) : refusalResponse(row, headers);
      }
      const query = parseDataQuery(stored.columns, new URL(request.url).searchParams);
      if (!query.ok)
        return dataError(400, "invalid_request", "The query is not valid.", {
          issues: query.issues,
          headers,
        });
      const page = await store.listRows(projectId, table.data, query.query);
      return page.ok
        ? json({
            ...page.value,
            rows: page.value.rows.map(visible),
            limit: query.query.limit,
            offset: query.query.offset,
          })
        : refusalResponse(page, headers);
    }
  }

  if (method === "GET") {
    if (rowId !== undefined) {
      const row = await store.getRow(projectId, table.data, rowId, owner);
      return row.ok ? json({ row: row.value }) : refusalResponse(row, headers);
    }
    const query = parseDataQuery(stored.columns, new URL(request.url).searchParams);
    if (!query.ok)
      return dataError(400, "invalid_request", "The query is not valid.", {
        issues: query.issues,
        headers,
      });
    const page = await store.listRows(projectId, table.data, query.query, owner);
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
      owner,
    );
    if (!inserted.ok) return refusalResponse(inserted, headers);
    for (const row of inserted.value.rows) changed("insert", row);
    return json(many ? { rows: inserted.value.rows } : { row: inserted.value.rows[0] }, 201);
  }
  if (method === "PATCH" && rowId !== undefined) {
    const body = await readBody(request, PatchSchema, MAX_BODY_BYTES, headers);
    if (!body.ok) return body.response;
    const updated = await store.updateRow(projectId, table.data, rowId, body.value, owner);
    if (!updated.ok) return refusalResponse(updated, headers);
    changed("update", updated.value.row);
    return json({ row: updated.value.row });
  }
  if (method === "DELETE" && rowId !== undefined) {
    const deleted = await store.deleteRow(projectId, table.data, rowId, owner);
    if (!deleted.ok) return refusalResponse(deleted, headers);
    changed("delete", deleted.value.row);
    return json({ row: deleted.value.row });
  }
  return dataError(
    405,
    "method_not_allowed",
    "Use GET, POST on a table, or GET, PATCH, DELETE on a row.",
    { headers },
  );
}
