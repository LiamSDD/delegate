import { createHash } from "node:crypto";

import { parseDataQuery } from "@delegate/studio";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace } from "../client";
import { createDbCodeProjectStore, type CodeTenant } from "../studio-code";
import { asAppLogin, createTestDb, type TestDb } from "../testing/pglite";
import {
  createAppServicesStore,
  createDbProjectDataStore,
  createPublicDataReader,
  resolveDataKey,
} from ".";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

const inApp = <T>(fn: () => Promise<T>) => asAppLogin(db, fn);
const store = (tenant: CodeTenant) => createDbProjectDataStore(db, tenant);

async function projectFor(): Promise<{ tenant: CodeTenant; projectId: string }> {
  const tenant = await inApp(() => createGuestWorkspace(db));
  const projectId = crypto.randomUUID();
  const created = await inApp(() =>
    createDbCodeProjectStore(db, tenant).createProject({
      id: projectId,
      name: "Shop",
      templateId: "next-fullstack",
    }),
  );
  expect(created.ok).toBe(true);
  return { tenant, projectId };
}

const query = (params: string) => {
  const parsed = parseDataQuery(
    [
      { name: "title", type: "text", required: true, unique: true },
      { name: "price", type: "number", required: false, unique: false },
    ],
    new URLSearchParams(params),
  );
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return parsed.query;
};

describe("project data store", () => {
  it("creates a table, then inserts, filters, updates and deletes rows", async () => {
    const { tenant, projectId } = await projectFor();
    const data = store(tenant);
    const table = await inApp(() =>
      data.createTable(projectId, {
        name: "products",
        columns: [
          { name: "title", type: "text", required: true, unique: true },
          { name: "price", type: "number" },
        ],
      }),
    );
    expect(table.ok).toBe(true);
    const inserted = await inApp(() =>
      data.insertRows(projectId, "products", [
        { title: "Mug", price: 12 },
        { title: "Cap", price: 20 },
      ]),
    );
    if (!inserted.ok) throw new Error(inserted.message);
    expect(inserted.value.rows.map((row) => row.title)).toEqual(["Mug", "Cap"]);

    const duplicate = await inApp(() => data.insertRows(projectId, "products", [{ title: "Mug" }]));
    expect(duplicate).toMatchObject({ ok: false, refusal: "unique" });
    const invalid = await inApp(() => data.insertRows(projectId, "products", [{ price: "free" }]));
    expect(invalid).toMatchObject({ ok: false, refusal: "invalid" });

    const cheap = await inApp(() =>
      data.listRows(projectId, "products", query("price=lt.15&sort=title")),
    );
    if (!cheap.ok) throw new Error(cheap.message);
    expect(cheap.value.total).toBe(1);
    expect(cheap.value.rows[0]?.title).toBe("Mug");

    const mug = inserted.value.rows[0];
    if (mug === undefined) throw new Error("no row");
    const updated = await inApp(() => data.updateRow(projectId, "products", mug.id, { price: 14 }));
    expect(updated).toMatchObject({ ok: true, value: { row: { title: "Mug", price: 14 } } });
    const removed = await inApp(() => data.deleteRow(projectId, "products", mug.id));
    expect(removed.ok).toBe(true);
    const usage = await inApp(() => data.usage(projectId));
    expect(usage).toMatchObject({ tables: 1, rows: 1 });
  });

  it("enforces the table, row and byte quotas in the database", async () => {
    const { tenant, projectId } = await projectFor();
    const data = store(tenant);
    for (let index = 0; index < 20; index += 1) {
      const made = await inApp(() =>
        data.createTable(projectId, { name: `t${String(index)}`, columns: [] }),
      );
      expect(made.ok).toBe(true);
    }
    expect(
      await inApp(() => data.createTable(projectId, { name: "one_more", columns: [] })),
    ).toMatchObject({
      ok: false,
      refusal: "table_quota",
    });
    await db.execute(
      sql`update studio_project_services set row_count = 9999 where project_id = ${projectId}`,
    );
    expect((await inApp(() => data.insertRows(projectId, "t0", [{}]))).ok).toBe(true);
    expect(await inApp(() => data.insertRows(projectId, "t0", [{}]))).toMatchObject({
      ok: false,
      refusal: "row_quota",
    });
    await db.execute(
      sql`update studio_project_services set row_count = 0, data_bytes = 10485755 where project_id = ${projectId}`,
    );
    expect(await inApp(() => data.insertRows(projectId, "t1", [{}, {}, {}, {}, {}]))).toMatchObject(
      {
        ok: false,
        refusal: "byte_quota",
      },
    );
  });

  it("never shows one project's rows to another workspace, and serves only public tables to the reader", async () => {
    const a = await projectFor();
    const b = await projectFor();
    await inApp(() =>
      store(a.tenant).createTable(a.projectId, {
        name: "notes",
        columns: [{ name: "body", type: "text" }],
      }),
    );
    await inApp(() =>
      store(a.tenant).createTable(a.projectId, {
        name: "posts",
        columns: [{ name: "body", type: "text" }],
        publicRead: true,
      }),
    );
    await inApp(() => store(a.tenant).insertRows(a.projectId, "notes", [{ body: "private" }]));
    await inApp(() => store(a.tenant).insertRows(a.projectId, "posts", [{ body: "hello" }]));

    expect(await inApp(() => store(b.tenant).listTables(a.projectId))).toBeNull();
    expect(
      await inApp(() => store(b.tenant).listRows(a.projectId, "notes", query(""))),
    ).toMatchObject({
      ok: false,
      refusal: "not_found",
    });
    expect(
      await inApp(() => store(b.tenant).insertRows(a.projectId, "notes", [{ body: "x" }])),
    ).toMatchObject({
      ok: false,
      refusal: "not_found",
    });

    const reader = createPublicDataReader(db);
    expect(await inApp(() => reader.table(a.projectId, "notes"))).toBeNull();
    const posts = await inApp(() => reader.table(a.projectId, "posts"));
    if (posts === null) throw new Error("public table hidden");
    const page = await inApp(() => reader.listRows(posts, query("sort=-created_at")));
    expect(page.rows.map((row) => row.body)).toEqual(["hello"]);
  });

  it("resolves a key only to its own project while the creator is a member", async () => {
    const { tenant, projectId } = await projectFor();
    const secret = `dpd_abcdefgh_${"x".repeat(32)}`;
    const keyHash = createHash("sha256").update(secret).digest("hex");
    const created = await inApp(() =>
      store(tenant).createKey(projectId, { name: "app", prefix: "dpd_abcdefgh", keyHash }),
    );
    expect(created.ok).toBe(true);
    expect(await inApp(() => resolveDataKey(db, "dpd_abcdefgh", keyHash))).toMatchObject({
      projectId,
      userId: tenant.userId,
    });
    expect(await inApp(() => resolveDataKey(db, "dpd_abcdefgh", "0".repeat(64)))).toBeNull();
    if (created.ok) await inApp(() => store(tenant).revokeKey(projectId, created.value.id));
    expect(await inApp(() => resolveDataKey(db, "dpd_abcdefgh", keyHash))).toBeNull();
  });
});

describe("project file storage", () => {
  it("enforces the 25 MB project quota in the database and counts deletes back", async () => {
    const { tenant, projectId } = await projectFor();
    const services = createAppServicesStore(db, tenant);
    const ensured = await inApp(() => store(tenant).ensure(projectId));
    if (!ensured.ok) throw new Error(ensured.message);
    const bucket = await inApp(() =>
      services.createBucket(ensured.value, { name: "files", publicRead: false, ownedFiles: false }),
    );
    expect(bucket.ok).toBe(true);
    const file = (size: number) => ({
      name: "a.bin",
      contentType: "application/octet-stream",
      content: new Uint8Array(size),
      sha256: "0".repeat(64),
      owner: null,
    });
    const stored = await inApp(() => services.putFile(ensured.value, "files", file(1024)));
    if (!stored.ok) throw new Error(stored.message);
    expect(await inApp(() => services.usage(projectId))).toMatchObject({ files: 1, bytes: 1024 });
    await db.execute(
      sql`update studio_project_services set file_bytes = 26214000 where project_id = ${projectId}`,
    );
    expect(await inApp(() => services.putFile(ensured.value, "files", file(1024)))).toMatchObject({
      ok: false,
      refusal: "file_quota",
    });
    expect(
      await inApp(() => services.putFile(ensured.value, "files", file(5_242_881))),
    ).toMatchObject({
      ok: false,
      refusal: "file_too_large",
    });
    expect((await inApp(() => services.deleteFile(projectId, "files", stored.value.id))).ok).toBe(
      true,
    );
    expect(await inApp(() => services.usage(projectId))).toMatchObject({
      files: 0,
      bytes: 26212976,
    });
  });
});
