import { randomBytes } from "node:crypto";

import { withTenant } from "@delegate/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import { createSecretBox } from "../../secrets";
import { type GuestSession, resolveGuest, SESSION_COOKIE, signSession } from "../../session";
import { codeProjectStore } from "../code-store";
import { STUDIO_ON, STUDIO_TEST_SECRET, studioTestDeps, studioTestRequest } from "../testing";
import { onDataChange, type DataChange } from "./events";
import {
  DEFAULT_INTEGRATION_PARTS,
  serveIntegrations,
  type IntegrationParts,
} from "./integrations";
import { OWNER_DATA_PARTS, serveProjectData, type OwnerDataParts } from "./owner-api";
import { serveDataApi } from "./rest-api";
import { createDataClient } from "../../../../../../templates/studio/next-fullstack/lib/delegate-data";
import { dataApiUrl, projectEnv } from "./secrets";

let app: AppDatabase;
const box = createSecretBox(randomBytes(32));
const ownerParts: OwnerDataParts = { ...OWNER_DATA_PARTS, box: () => box };

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

interface Owner {
  session: GuestSession;
  cookie: string;
  projectId: string;
}

async function owner(): Promise<Owner> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  const projectId = crypto.randomUUID();
  const created = await codeProjectStore(app, session).createProject({
    id: projectId,
    name: "Tasks",
    templateId: "next-fullstack",
  });
  expect(created.ok).toBe(true);
  return {
    session,
    projectId,
    cookie: `${SESSION_COOKIE}=${signSession(session, STUDIO_TEST_SECRET)}`,
  };
}

const deps = studioTestDeps(null, null, { app: () => Promise.resolve(app) });

function ownerCall(who: Owner, method: string, path: string[], body?: unknown) {
  const suffix = path.length === 0 ? "" : `/${path.join("/")}`;
  return serveProjectData(
    studioTestRequest(`/api/studio/projects/${who.projectId}/data${suffix}`, {
      method,
      headers: { cookie: who.cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    who.projectId,
    path,
    deps,
    STUDIO_ON,
    ownerParts,
  );
}

function apiCall(
  path: string[],
  init: { method?: string; key?: string; body?: unknown; origin?: string; query?: string } = {},
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "198.51.100.7",
  };
  if (init.key !== undefined) headers.authorization = `Bearer ${init.key}`;
  if (init.origin !== undefined) headers.origin = init.origin;
  return serveDataApi(
    new Request(`http://localhost:3000/api/data/v1/${path.join("/")}${init.query ?? ""}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    path,
    { app: () => Promise.resolve(app) },
    STUDIO_ON,
  );
}

const RowResponse = z.object({ row: z.object({ id: z.uuid() }).catchall(z.unknown()) });

async function createKey(who: Owner): Promise<string> {
  const response = await ownerCall(who, "POST", ["_keys"], { name: "app", saveForBuilds: true });
  expect(response.status).toBe(201);
  const body = z
    .object({ secret: z.string(), savedForBuilds: z.boolean() })
    .parse(await response.json());
  expect(body.savedForBuilds).toBe(true);
  return body.secret;
}

describe("project database through the owner handlers and the Data API", () => {
  it("creates a table and changes rows in the UI and over the API, emitting every change", async () => {
    const changes: DataChange[] = [];
    const stop = onDataChange((change) => {
      changes.push(change);
    });
    const who = await owner();
    const made = await ownerCall(who, "POST", [], {
      name: "tasks",
      columns: [
        { name: "title", type: "text", required: true },
        { name: "done", type: "boolean", default: false },
      ],
    });
    expect(made.status).toBe(201);

    const added = await ownerCall(who, "POST", ["tasks", "rows"], {
      row: { title: "Write the plan" },
    });
    expect(added.status).toBe(201);
    const first = RowResponse.parse(await added.json()).row;
    expect(first.done).toBe(false);
    expect(
      (await ownerCall(who, "PATCH", ["tasks", "rows", first.id], { row: { done: true } })).status,
    ).toBe(200);
    expect((await ownerCall(who, "DELETE", ["tasks", "rows", first.id])).status).toBe(200);

    const key = await createKey(who);
    const inserted = await apiCall([who.projectId, "tasks"], {
      method: "POST",
      key,
      body: { title: "Ship it" },
    });
    expect(inserted.status).toBe(201);
    const row = RowResponse.parse(await inserted.json()).row;
    const listed = await apiCall([who.projectId, "tasks"], {
      key,
      query: "?done=eq.false&sort=title",
    });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      total: 1,
      rows: [{ id: row.id, title: "Ship it" }],
    });
    const patched = await apiCall([who.projectId, "tasks", row.id], {
      method: "PATCH",
      key,
      body: { done: true },
    });
    expect(await patched.json()).toMatchObject({ row: { done: true } });
    const invalid = await apiCall([who.projectId, "tasks"], {
      method: "POST",
      key,
      body: { title: 7 },
    });
    expect(invalid.status).toBe(400);
    expect(
      (await apiCall([who.projectId, "tasks", row.id], { method: "DELETE", key })).status,
    ).toBe(200);

    stop();
    expect(changes.map((change) => `${change.table}:${change.op}`)).toEqual([
      "tasks:insert",
      "tasks:update",
      "tasks:delete",
      "tasks:insert",
      "tasks:update",
      "tasks:delete",
    ]);
    expect(changes.every((change) => change.projectId === who.projectId)).toBe(true);
  });

  it("answers 401 without a valid key and 403 for another project's key or a foreign origin", async () => {
    const a = await owner();
    const b = await owner();
    await ownerCall(a, "POST", [], { name: "notes", columns: [{ name: "body", type: "text" }] });
    await ownerCall(b, "POST", [], { name: "notes", columns: [{ name: "body", type: "text" }] });
    await ownerCall(a, "POST", ["notes", "rows"], { row: { body: "only for a" } });
    const keyB = await createKey(b);

    expect((await apiCall([a.projectId, "notes"])).status).toBe(401);
    expect(
      (await apiCall([a.projectId, "notes"], { method: "POST", body: { body: "x" } })).status,
    ).toBe(401);
    expect(
      (await apiCall([a.projectId, "notes"], { key: `dpd_abcdefgh_${"y".repeat(32)}` })).status,
    ).toBe(401);
    expect((await apiCall([a.projectId, "notes"], { key: "not-a-key" })).status).toBe(401);
    const cross = await apiCall([a.projectId, "notes"], { key: keyB });
    expect(cross.status).toBe(403);
    expect(JSON.stringify(await cross.json())).not.toContain("only for a");
    const own = await apiCall([b.projectId, "notes"], { key: keyB });
    expect(await own.json()).toMatchObject({ total: 0, rows: [] });
    expect(
      (await apiCall([b.projectId, "notes"], { key: keyB, origin: "https://elsewhere.example" }))
        .status,
    ).toBe(403);
  });

  it("serves a public table read-only without a key", async () => {
    const who = await owner();
    await ownerCall(who, "POST", [], {
      name: "menu",
      columns: [{ name: "dish", type: "text" }],
      publicRead: true,
    });
    await ownerCall(who, "POST", ["menu", "rows"], { row: { dish: "Soup" } });
    const read = await apiCall([who.projectId, "menu"]);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ rows: [{ dish: "Soup" }] });
    expect(
      (await apiCall([who.projectId, "menu"], { method: "POST", body: { dish: "Cake" } })).status,
    ).toBe(401);
  });

  it("lets the generated app's typed client read and write through the Data API", async () => {
    const who = await owner();
    await ownerCall(who, "POST", [], {
      name: "orders",
      columns: [
        { name: "item", type: "text", required: true },
        { name: "qty", type: "integer", default: 1 },
      ],
    });
    const key = await createKey(who);
    const client = createDataClient({
      url: dataApiUrl("http://localhost:3000", who.projectId),
      key,
      fetch: (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname.replace(/^\/api\/data\/v1\//, "").split("/");
        return serveDataApi(request, path, { app: () => Promise.resolve(app) }, STUDIO_ON);
      },
    });
    const created = await client.insert("orders", { item: "Tea" });
    expect(created).toMatchObject({ item: "Tea", qty: 1 });
    await client.insertMany("orders", [
      { item: "Cake", qty: 3 },
      { item: "Jam", qty: 2 },
    ]);
    const big = await client.list("orders", {
      where: { qty: { op: "gte", value: 2 } },
      sort: "item",
    });
    expect(big.rows.map((row) => row.item)).toEqual(["Cake", "Jam"]);
    expect(await client.update("orders", created.id, { qty: 5 })).toMatchObject({ qty: 5 });
    await client.remove("orders", created.id);
    expect(await client.get("orders", created.id)).toBeNull();
    await expect(client.insert("orders", { qty: 2 })).rejects.toMatchObject({
      status: 400,
      code: "invalid",
    });
  });

  it("enforces the table quota through the owner handler", async () => {
    const who = await owner();
    for (let index = 0; index < 20; index += 1)
      expect((await ownerCall(who, "POST", [], { name: `t${String(index)}` })).status).toBe(201);
    const refused = await ownerCall(who, "POST", [], { name: "t20" });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "table_quota" } });
  });
});

describe("project secrets and integrations", () => {
  it("seals the data key at rest and returns it through projectEnv", async () => {
    const who = await owner();
    const key = await createKey(who);
    const stored = z
      .object({ rows: z.array(z.object({ name: z.string(), ciphertext: z.string() })) })
      .parse(
        await withTenant(app.db, who.session.userId, (tx) =>
          tx.execute(
            sql`select name, ciphertext from studio_project_secrets where project_id = ${who.projectId}`,
          ),
        ),
      ).rows;
    expect(stored.map((row) => row.name).sort()).toEqual([
      "DELEGATE_DATA_KEY",
      "DELEGATE_DATA_URL",
    ]);
    expect(
      stored.every((row) => row.ciphertext.startsWith("v1.") && !row.ciphertext.includes(key)),
    ).toBe(true);
    const env = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(env.DELEGATE_DATA_KEY).toBe(key);
    expect(env.DELEGATE_DATA_URL).toBe(`http://localhost:3000/api/data/v1/${who.projectId}`);
    const stranger = await owner();
    expect(await projectEnv(who.projectId, { app, userId: stranger.session.userId, box })).toEqual(
      {},
    );
  });

  it("tests a Stripe test key with a real-shaped, guarded call through the injected fetch", async () => {
    const who = await owner();
    const calls: { url: string; auth: string | null }[] = [];
    const parts: IntegrationParts = {
      ...DEFAULT_INTEGRATION_PARTS,
      box: () => box,
      resolveDns: () => Promise.resolve(["93.184.216.34"]),
      githubLogin: () => Promise.resolve(undefined),
      fetch: (input, init) => {
        calls.push({
          url: new Request(input).url,
          auth: new Headers(init?.headers).get("authorization"),
        });
        return Promise.resolve(
          Response.json({ object: "balance", available: [{ amount: 0, currency: "usd" }] }),
        );
      },
    };
    const call = (method: string, path: string[], body?: unknown) =>
      serveIntegrations(
        studioTestRequest(`/api/studio/projects/${who.projectId}/integrations/${path.join("/")}`, {
          method,
          headers: { cookie: who.cookie, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        who.projectId,
        path,
        deps,
        STUDIO_ON,
        parts,
      );
    const live = await call("POST", [], {
      kind: "stripe",
      values: { STRIPE_SECRET_KEY: ["sk", "live", "abcdefghijklmnop"].join("_") },
    });
    expect(live.status).toBe(400);
    const testKey = ["sk", "test", "abcdefghijklmnop1234"].join("_");
    expect(
      (await call("POST", [], { kind: "stripe", values: { STRIPE_SECRET_KEY: testKey } })).status,
    ).toBe(201);
    const tested = await call("POST", ["test"], { kind: "stripe" });
    expect(await tested.json()).toMatchObject({ kind: "stripe", ok: true });
    expect(calls).toEqual([
      { url: "https://api.stripe.com/v1/balance", auth: `Bearer ${testKey}` },
    ]);
    const view = await call("GET", []);
    const listed = JSON.stringify(await view.json());
    expect(listed).not.toContain(testKey);
    expect(listed).toContain("STRIPE_SECRET_KEY");
    const env = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(env.STRIPE_SECRET_KEY).toBe(testKey);
  });
});
