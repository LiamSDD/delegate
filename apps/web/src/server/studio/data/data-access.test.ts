import { randomBytes } from "node:crypto";

import { createDbProjectDataStore } from "@delegate/db/studio-data";
import {
  previewEnvValue,
  type QuotaDecision,
  type QuotaStore,
  type QuotaTake,
} from "@delegate/studio";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { type AppDatabase, createPgliteAppDatabase } from "../../db";
import { createSecretBox } from "../../secrets";
import {
  createAuthClient,
  dataClient,
  MISSING_DATA_ENV,
} from "../../../../../../templates/studio/next-fullstack/lib/delegate-data";
import { STUDIO_ON } from "../testing";
import { uploadLimit } from "./app-api";
import { dataHarness } from "./data-testing";
import { serveDataApi } from "./rest-api";
import { projectEnv } from "./secrets";
import { dataChangeListenerCount, onDataChange } from "./events";
import { dataApiRouteDeps } from "./route-deps";

const RowResponse = z.object({ row: z.object({ id: z.uuid() }).catchall(z.unknown()) });

const counters = new Map<string, number>();

function countingQuotas(): QuotaStore {
  const decide = (input: QuotaTake, commit: boolean): QuotaDecision => {
    const key = `${input.scope}\n${input.subject}`;
    const used = counters.get(key) ?? 0;
    const allowed = used + (input.cost ?? 1) <= input.limit;
    if (allowed && commit) counters.set(key, used + (input.cost ?? 1));
    return {
      allowed,
      scope: input.scope,
      used: allowed && commit ? used + 1 : used,
      limit: input.limit,
      resetsAt: new Date(Date.now() + input.windowSeconds * 1_000).toISOString(),
    };
  };
  return {
    take: (input) => Promise.resolve(decide(input, true)),
    takeAll: (takes) => {
      const refused = takes.map((take) => decide(take, false)).find((entry) => !entry.allowed);
      const decisions = refused === undefined ? takes.map((take) => decide(take, true)) : [];
      return Promise.resolve({
        allowed: refused === undefined,
        refused: refused ?? null,
        decisions,
      });
    },
    storageBytes: () => Promise.resolve(0),
  };
}

let app: AppDatabase;
const box = createSecretBox(randomBytes(32));
const kept: Promise<void>[] = [];
const ADDRESS_HEADER = "x-forwarded-for";
const harness = dataHarness(() => app, box, {
  addressHeader: ADDRESS_HEADER,
  api: {
    keepAlive: (work) => {
      kept.push(work);
    },
  },
});

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

describe("data changes from generated apps", () => {
  it("registers the workflow bridge on the Data API route itself", () => {
    const before = dataChangeListenerCount();
    const deps = dataApiRouteDeps();
    expect(deps.keepAlive).toBeTypeOf("function");
    expect(dataChangeListenerCount()).toBeGreaterThanOrEqual(Math.max(1, before));
  });

  it("hands every change dispatch to keepAlive so it finishes after the response", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "orders",
      columns: [{ name: "item", type: "text", required: true }],
    });
    const { secret } = await harness.createKey(who);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    const stop = onDataChange(async (change) => {
      await gate;
      seen.push(`${change.table}:${change.op}`);
    });
    kept.length = 0;
    const response = await harness.api([who.projectId, "orders"], {
      method: "POST",
      token: secret,
      body: { item: "Tea" },
    });
    expect(response.status).toBe(201);
    expect(kept).toHaveLength(1);
    expect(seen).toEqual([]);
    release();
    await Promise.all(kept);
    expect(seen).toEqual(["orders:insert"]);
    stop();
  });
});

describe("upload limit", () => {
  it("reports and enforces the platform's smaller body limit on Vercel", async () => {
    const vercel = dataHarness(() => app, box, {
      addressHeader: ADDRESS_HEADER,
      env: { ...STUDIO_ON, VERCEL: "1" },
    });
    expect(uploadLimit({})).toBe(5_242_880);
    expect(uploadLimit({ VERCEL: "1" })).toBe(4_194_304);
    const who = await vercel.owner();
    expect((await vercel.ownerCall(who, "POST", ["_buckets"], { name: "photos" })).status).toBe(
      201,
    );
    const overview = await vercel.ownerCall(who, "GET", ["_buckets"]);
    expect(await overview.json()).toMatchObject({ usage: { fileLimit: 4_194_304 } });
    const refused = await vercel.ownerCall(
      who,
      "POST",
      ["_buckets", "photos", "files"],
      undefined,
      {
        query: "?name=big.bin",
        raw: new Uint8Array(4_194_305),
        type: "application/octet-stream",
      },
    );
    expect(refused.status).toBe(413);
    expect(await refused.json()).toMatchObject({
      error: { code: "too_large", message: "A file is at most 4 MB." },
    });
  });
});

describe("revoking the key saved for builds", () => {
  it("removes DELEGATE_DATA_KEY from the project's build variables", async () => {
    const who = await harness.owner();
    const first = await harness.createKey(who, { name: "first", saveForBuilds: true });
    const second = await harness.createKey(who, { name: "second", saveForBuilds: false });
    const overview: unknown = await (await harness.ownerCall(who, "GET", [])).json();
    expect(overview).toMatchObject({ buildsKeyPrefix: first.secret.slice(0, 12) });
    const other = await harness.ownerCall(who, "DELETE", ["_keys", second.id]);
    expect(await other.json()).toEqual({ revoked: second.id, removedFromBuilds: false });
    const env = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(env.DELEGATE_DATA_KEY).toBe(first.secret);
    const revoked = await harness.ownerCall(who, "DELETE", ["_keys", first.id]);
    expect(await revoked.json()).toEqual({ revoked: first.id, removedFromBuilds: true });
    const after = await projectEnv(who.projectId, { app, userId: who.session.userId, box });
    expect(after.DELEGATE_DATA_KEY).toBeUndefined();
    expect(await (await harness.ownerCall(who, "GET", [])).json()).toMatchObject({
      buildsKeyPrefix: null,
    });
  });
});

describe("generated app data client", () => {
  it("refuses to keep production data in memory when the data key is missing", () => {
    expect(() => dataClient({ NODE_ENV: "production" })).toThrow(MISSING_DATA_ENV);
    expect(() =>
      dataClient({ NODE_ENV: "production", DELEGATE_DATA_URL: "https://x.example/api/data/v1/p" }),
    ).toThrow(MISSING_DATA_ENV);
    const preview = dataClient({
      NODE_ENV: "production",
      DELEGATE_DATA_URL: previewEnvValue("DELEGATE_DATA_URL", "1"),
      DELEGATE_DATA_KEY: previewEnvValue("DELEGATE_DATA_KEY", "1"),
    });
    expect(preview).toBe(dataClient({ NODE_ENV: "development" }));
  });
});

const Rows = z.object({ rows: z.array(z.record(z.string(), z.unknown())), total: z.number() });

describe("public read together with owned rows", () => {
  it("shows every row to everyone while owners still change only their own", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "posts",
      columns: [{ name: "body", type: "text", required: true }],
    });
    expect((await harness.ownerCall(who, "PATCH", ["posts"], { ownedRows: true })).status).toBe(
      200,
    );
    const ann = await harness.signUp(who.projectId, "ann@example.com");
    const bob = await harness.signUp(who.projectId, "bob@example.com");
    const write = (token: string, body: string) =>
      harness.api([who.projectId, "posts"], { method: "POST", token, body: { body } });
    expect((await write(ann.token, "from ann")).status).toBe(201);
    const bobs = RowResponse.parse(await (await write(bob.token, "from bob")).json()).row;

    const privateRead = Rows.parse(
      await (await harness.api([who.projectId, "posts"], { token: ann.token })).json(),
    );
    expect(privateRead.rows.map((row) => row.body)).toEqual(["from ann"]);
    expect((await harness.api([who.projectId, "posts"])).status).toBe(401);

    expect((await harness.ownerCall(who, "PATCH", ["posts"], { publicRead: true })).status).toBe(
      200,
    );
    const anonymous = Rows.parse(await (await harness.api([who.projectId, "posts"])).json());
    expect(anonymous.rows.map((row) => row.body).sort()).toEqual(["from ann", "from bob"]);
    expect(anonymous.rows.every((row) => !("owner_id" in row))).toBe(true);
    const signedIn = Rows.parse(
      await (await harness.api([who.projectId, "posts"], { token: ann.token })).json(),
    );
    expect(signedIn.total).toBe(2);
    expect(signedIn.rows.find((row) => row.body === "from ann")?.owner_id).toBe(ann.id);
    expect(signedIn.rows.find((row) => row.body === "from bob")).not.toHaveProperty("owner_id");
    const single = await harness.api([who.projectId, "posts", bobs.id], { token: ann.token });
    expect(await single.json()).toMatchObject({ row: { body: "from bob" } });
    const foreign = await harness.api([who.projectId, "posts", bobs.id], {
      method: "PATCH",
      token: ann.token,
      body: { body: "edited by ann" },
    });
    expect(foreign.status).toBe(404);
    const removed = await harness.api([who.projectId, "posts", bobs.id], {
      method: "DELETE",
      token: ann.token,
    });
    expect(removed.status).toBe(404);
  });
});

describe("sign-in limits for apps that call from their own server", () => {
  it("keys the per-address limit on the visitor address the app forwards with its data key", async () => {
    const counted = dataHarness(() => app, box, {
      addressHeader: ADDRESS_HEADER,
      api: { quotas: () => countingQuotas() },
    });
    const who = await counted.owner();
    await counted.ownerCall(who, "POST", [], { name: "notes", columns: [] });
    const { secret } = await counted.createKey(who);
    const server = "192.0.2.50";
    const attempt = (n: number, visitor: string, token?: string) =>
      counted.api([who.projectId, "auth", "signin"], {
        method: "POST",
        address: server,
        ...(token === undefined ? {} : { token }),
        headers: { "x-delegate-client-ip": visitor },
        body: { email: `nobody${String(n)}@example.com`, password: "wrong password" },
      });
    for (let n = 0; n < 20; n += 1)
      expect((await attempt(n, "198.51.100.10", secret)).status).toBe(401);
    expect((await attempt(20, "198.51.100.10", secret)).status).toBe(429);
    expect((await attempt(21, "198.51.100.11", secret)).status).toBe(401);
    for (let n = 30; n < 50; n += 1)
      expect((await attempt(n, `198.51.100.${String(n)}`)).status).toBe(401);
    expect((await attempt(50, "198.51.100.99")).status).toBe(429);
  });

  it("sends the data key and the visitor address from the template's auth client", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], { name: "notes", columns: [] });
    const { secret } = await harness.createKey(who);
    const seen: { auth: string | null; ip: string | null }[] = [];
    const auth = createAuthClient({
      url: `http://localhost:3000/api/data/v1/${who.projectId}`,
      key: secret,
      clientIp: "198.51.100.77, 10.0.0.1",
      fetch: (input, init) => {
        const request = new Request(input, init);
        seen.push({
          auth: request.headers.get("authorization"),
          ip: request.headers.get("x-delegate-client-ip"),
        });
        const path = new URL(request.url).pathname.replace(/^\/api\/data\/v1\//, "").split("/");
        return serveDataApi(
          request,
          path,
          { app: () => Promise.resolve(app), box: () => box },
          STUDIO_ON,
        );
      },
    });
    const created = await auth.signUp("dana@example.com", "correct horse battery");
    expect(created.user.email).toBe("dana@example.com");
    expect(await auth.me(created.session.token)).toMatchObject({ email: "dana@example.com" });
    expect(seen[0]).toEqual({ auth: `Bearer ${secret}`, ip: "198.51.100.77" });
    expect(seen[1]).toEqual({ auth: `Bearer ${created.session.token}`, ip: null });
  });
});

describe("browser calls from the project's own sites", () => {
  it("answers CORS for a verified custom domain and refuses an unverified one", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "menu",
      columns: [{ name: "dish", type: "text" }],
      publicRead: true,
    });
    const synced = await createDbProjectDataStore(app.db, {
      userId: who.session.userId,
    }).syncDomains(who.projectId, "hosted", [
      { host: "shop.example.com", verified: true },
      { host: "pending.example.com", verified: false },
    ]);
    expect(synced.ok).toBe(true);
    const preflight = await harness.api([who.projectId, "menu"], {
      method: "OPTIONS",
      origin: "https://shop.example.com",
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://shop.example.com");
    const read = await harness.api([who.projectId, "menu"], { origin: "https://shop.example.com" });
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBe("https://shop.example.com");
    const pending = await harness.api([who.projectId, "menu"], {
      origin: "https://pending.example.com",
    });
    expect(pending.status).toBe(403);
    expect(pending.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("key scopes and public insert", () => {
  it("keeps read-only and table-limited keys to what they were made for", async () => {
    const who = await harness.owner();
    for (const name of ["orders", "notes"])
      await harness.ownerCall(who, "POST", [], { name, columns: [{ name: "body", type: "text" }] });
    const reader = await harness.createKey(who, {
      name: "reader",
      saveForBuilds: false,
      access: "read",
      tables: ["orders"],
    });
    expect((await harness.api([who.projectId, "orders"], { token: reader.secret })).status).toBe(
      200,
    );
    const write = await harness.api([who.projectId, "orders"], {
      method: "POST",
      token: reader.secret,
      body: { body: "x" },
    });
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ error: { message: "This key is read-only." } });
    expect((await harness.api([who.projectId, "notes"], { token: reader.secret })).status).toBe(
      403,
    );
    expect(
      (await harness.api([who.projectId, "storage", "photos"], { token: reader.secret })).status,
    ).toBe(403);
    const unknown = await harness.ownerCall(who, "POST", ["_keys"], {
      name: "bad",
      tables: ["missing"],
    });
    expect(unknown.status).toBe(400);
    const listed = (await (await harness.ownerCall(who, "GET", [])).json()) as {
      keys: { name: string; access: string; tables: string[] | null }[];
    };
    expect(listed.keys.find((key) => key.name === "reader")).toMatchObject({
      access: "read",
      tables: ["orders"],
    });
  });

  it("lets anyone add one row to a public-insert table, without reading it back", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "waitlist",
      columns: [{ name: "email", type: "text", required: true }],
    });
    const closed = await harness.api([who.projectId, "waitlist"], {
      method: "POST",
      body: { email: "a@example.com" },
    });
    expect(closed.status).toBe(401);
    expect(
      (await harness.ownerCall(who, "PATCH", ["waitlist"], { publicInsert: true })).status,
    ).toBe(200);
    const added = await harness.api([who.projectId, "waitlist"], {
      method: "POST",
      address: "198.51.100.40",
      body: { email: "a@example.com" },
    });
    expect(added.status).toBe(201);
    const body = z
      .object({ row: z.object({ id: z.uuid(), created_at: z.string() }).strict() })
      .parse(await added.json());
    expect(body.row.id).toBeTruthy();
    expect((await harness.api([who.projectId, "waitlist"])).status).toBe(401);
    const batch = await harness.api([who.projectId, "waitlist"], {
      method: "POST",
      address: "198.51.100.40",
      body: [{ email: "b@example.com" }],
    });
    expect(batch.status).toBe(400);
    for (let n = 0; n < 28; n += 1)
      expect(
        (
          await harness.api([who.projectId, "waitlist"], {
            method: "POST",
            address: "198.51.100.40",
            body: { email: `p${String(n)}@example.com` },
          })
        ).status,
      ).toBe(201);
    const limited = await harness.api([who.projectId, "waitlist"], {
      method: "POST",
      address: "198.51.100.40",
      body: { email: "late@example.com" },
    });
    expect(limited.status).toBe(429);
    const rows = await harness.ownerCall(who, "GET", ["waitlist", "rows"], undefined, {
      query: "?limit=200",
    });
    expect(await rows.json()).toMatchObject({ total: 29 });
  });
});

describe("app sign-up controls", () => {
  it("closes sign-ups, admits invited emails only, and signs a user out everywhere", async () => {
    const who = await harness.owner();
    const join = (email: string) =>
      harness.api([who.projectId, "auth", "signup"], {
        method: "POST",
        body: { email, password: "correct horse battery" },
      });
    const first = await harness.signUp(who.projectId, "first@example.com");
    expect((await harness.ownerCall(who, "PATCH", ["_users"], { signups: "closed" })).status).toBe(
      200,
    );
    const closed = await join("second@example.com");
    expect(closed.status).toBe(403);
    expect(await closed.json()).toMatchObject({ error: { code: "signups_closed" } });
    expect((await harness.ownerCall(who, "PATCH", ["_users"], { signups: "invite" })).status).toBe(
      200,
    );
    expect((await join("third@example.com")).status).toBe(403);
    const invited = await harness.ownerCall(who, "POST", ["_users", "_invites"], {
      email: "Third@Example.com",
    });
    expect(invited.status).toBe(201);
    const overview = (await (await harness.ownerCall(who, "GET", ["_users"])).json()) as {
      signups: string;
      invites: { email: string }[];
    };
    expect(overview).toMatchObject({
      signups: "invite",
      invites: [{ email: "third@example.com" }],
    });
    expect((await join("third@example.com")).status).toBe(201);
    expect((await join("third@example.com")).status).toBe(403);
    const me = () => harness.api([who.projectId, "auth", "me"], { token: first.token });
    expect((await me()).status).toBe(200);
    const ended = await harness.ownerCall(who, "POST", ["_users", first.id, "signout"]);
    expect(await ended.json()).toEqual({ ended: 1 });
    expect((await me()).status).toBe(401);
    expect(
      (await harness.ownerCall(who, "DELETE", ["_users", "_invites", "nobody@example.com"])).status,
    ).toBe(404);
  });
});

describe("project data export and retention", () => {
  it("downloads every table, the app users without hashes and the stored files in one zip", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "notes",
      columns: [{ name: "body", type: "text" }],
    });
    await harness.ownerCall(who, "POST", ["notes", "rows"], { row: { body: "=SUM(A1)" } });
    await harness.signUp(who.projectId, "reader@example.com");
    await harness.ownerCall(who, "POST", ["_buckets"], { name: "photos" });
    await harness.ownerCall(who, "POST", ["_buckets", "photos", "files"], undefined, {
      query: "?name=cat.png",
      raw: new Uint8Array([137, 80, 78, 71]),
      type: "image/png",
    });
    const overview = (await (await harness.ownerCall(who, "GET", [])).json()) as {
      expiresAt: string | null;
    };
    expect(overview.expiresAt).not.toBeNull();
    const response = await harness.ownerCall(who, "GET", ["_export"]);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const names = Object.keys(files).sort();
    expect(names).toEqual(
      expect.arrayContaining(["README.txt", "app-users.csv", "schema.json", "tables/notes.csv"]),
    );
    expect(names.some((name) => /^storage\/photos\/[0-9a-f-]{36}-cat\.png$/.test(name))).toBe(true);
    const users = strFromU8(files["app-users.csv"] ?? new Uint8Array());
    expect(users).toContain("reader@example.com");
    expect(users).not.toMatch(/scrypt/);
    expect(strFromU8(files["tables/notes.csv"] ?? new Uint8Array())).toContain("'=SUM(A1)");
  });
});

describe("owner queries", () => {
  it("runs a read-only query over the project's tables and explains a refusal", async () => {
    const who = await harness.owner();
    await harness.ownerCall(who, "POST", [], {
      name: "customers",
      columns: [{ name: "name", type: "text", required: true }],
    });
    await harness.ownerCall(who, "POST", [], {
      name: "orders",
      columns: [
        { name: "customer", type: "reference", references: "customers" },
        { name: "total", type: "number" },
      ],
    });
    const ada = RowResponse.parse(
      await (
        await harness.ownerCall(who, "POST", ["customers", "rows"], { row: { name: "Ada" } })
      ).json(),
    ).row;
    for (const total of [5, 7])
      await harness.ownerCall(who, "POST", ["orders", "rows"], {
        row: { customer: ada.id, total },
      });
    const ran = await harness.ownerCall(who, "POST", ["_query"], {
      sql: "select c.name, sum(o.total) as spent from orders o join customers c on c.id = o.customer group by c.name",
    });
    expect(ran.status).toBe(200);
    const body = (await ran.json()) as { columns: string[]; rows: unknown[][] };
    expect(body.columns).toEqual(["name", "spent"]);
    expect(body.rows.map((row) => [row[0], Number(row[1])])).toEqual([["Ada", 12]]);
    const refused = await harness.ownerCall(who, "POST", ["_query"], {
      sql: "select set_config('role', 'x', false) from orders",
    });
    expect(refused.status).toBe(400);
    const failed = await harness.ownerCall(who, "POST", ["_query"], {
      sql: "select nope from orders",
    });
    expect(failed.status).toBe(422);
    expect(await failed.json()).toMatchObject({ error: { code: "query_failed" } });
  });
});
