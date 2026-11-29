import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace } from "../client";
import { createDbCodeProjectStore, type CodeTenant } from "../studio-code";
import { saveProjectSettings } from "../studio-settings";
import { asAppLogin, createTestDb, type TestDb } from "../testing/pglite";
import {
  createAppServicesStore,
  createDbProjectDataStore,
  projectDataOrigins,
  readAppAnalytics,
  recordAppView,
  resolveDataKey,
  runProjectQuery,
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

async function shop() {
  const { tenant, projectId } = await projectFor();
  const data = createDbProjectDataStore(db, tenant);
  expect(
    (
      await inApp(() =>
        data.createTable(projectId, {
          name: "customers",
          columns: [{ name: "name", type: "text", required: true }],
        }),
      )
    ).ok,
  ).toBe(true);
  expect(
    (
      await inApp(() =>
        data.createTable(projectId, {
          name: "orders",
          columns: [
            { name: "customer", type: "reference", references: "customers" },
            { name: "total", type: "number" },
          ],
        }),
      )
    ).ok,
  ).toBe(true);
  const people = await inApp(() =>
    data.insertRows(projectId, "customers", [{ name: "Ada" }, { name: "Bo" }]),
  );
  if (!people.ok) throw new Error(people.message);
  const [ada, bo] = people.value.rows;
  if (ada === undefined || bo === undefined) throw new Error("no customers");
  const orders = await inApp(() =>
    data.insertRows(projectId, "orders", [
      { customer: ada.id, total: 12 },
      { customer: ada.id, total: 30 },
      { customer: bo.id, total: 5 },
    ]),
  );
  expect(orders.ok).toBe(true);
  return { tenant, projectId, data };
}

describe("read-only project queries", () => {
  it("joins the project's own tables and returns typed columns", async () => {
    const { tenant, projectId } = await shop();
    const outcome = await inApp(() =>
      runProjectQuery(
        db,
        tenant,
        projectId,
        "select c.name, count(*) as orders, sum(o.total) as spent from orders o join customers c on c.id = o.customer group by c.name order by spent desc;",
      ),
    );
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.result.columns).toEqual(["name", "orders", "spent"]);
    expect(outcome.result.rows.map((row) => [row[0], Number(row[1]), Number(row[2])])).toEqual([
      ["Ada", 2, 42],
      ["Bo", 1, 5],
    ]);
    expect(outcome.result.truncated).toBe(false);
  });

  it("cannot reach Delegate's tables, another project or write anything", async () => {
    const mine = await shop();
    const theirs = await shop();
    await inApp(() => theirs.data.createTable(theirs.projectId, { name: "secrets", columns: [] }));
    const run = (text: string) =>
      inApp(() => runProjectQuery(db, mine.tenant, mine.projectId, text));
    expect(await run("select * from secrets")).toMatchObject({ ok: false, reason: "invalid" });
    expect(await run("select * from orders, studio_data_rows")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(await run("select * from orders, public.studio_data_rows")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(await run("select * from orders, public.users")).toMatchObject({
      ok: false,
      reason: "failed",
    });
    expect(
      await run("with gone as (delete from orders returning *) select * from gone"),
    ).toMatchObject({ ok: false, reason: "failed" });
    const left = await run("select count(*) as n from orders");
    if (!left.ok) throw new Error(left.message);
    expect(Number(left.result.rows[0]?.[0])).toBe(3);
    const failed = await run("select missing_column from orders");
    expect(failed).toMatchObject({ ok: false, reason: "failed" });
    if (!failed.ok) expect(failed.message).not.toContain("jsonb_to_recordset");
  });
});

describe("key access and table limits", () => {
  it("stores and resolves a read-only key limited to tables, following a rename", async () => {
    const { projectId, data } = await shop();
    const secret = `dpd_readonly_${"r".repeat(32)}`;
    const keyHash = createHash("sha256").update(secret).digest("hex");
    const created = await inApp(() =>
      data.createKey(projectId, {
        name: "reader",
        prefix: "dpd_readonly",
        keyHash,
        access: "read",
        tables: ["orders"],
      }),
    );
    expect(created).toMatchObject({ ok: true, value: { access: "read", tables: ["orders"] } });
    expect(await inApp(() => resolveDataKey(db, "dpd_readonly", keyHash))).toMatchObject({
      access: "read",
      tables: ["orders"],
    });
    expect((await inApp(() => data.updateTable(projectId, "orders", { name: "sales" }))).ok).toBe(
      true,
    );
    expect(await inApp(() => resolveDataKey(db, "dpd_readonly", keyHash))).toMatchObject({
      tables: ["sales"],
    });
    expect(
      await inApp(() => data.updateTable(projectId, "sales", { publicInsert: true })),
    ).toMatchObject({ ok: true, value: { publicInsert: true } });
  });
});

describe("app sign-up controls", () => {
  it("lets the owner close sign-ups or allow invited emails only", async () => {
    const { tenant, projectId, data } = await shop();
    const ensured = await inApp(() => data.ensure(projectId));
    if (!ensured.ok) throw new Error(ensured.message);
    const services = createAppServicesStore(db, tenant);
    const join = (email: string) =>
      inApp(() =>
        services.signUp(ensured.value, {
          email,
          passwordHash: `scrypt$16384$8$1$${"a".repeat(22)}$${"b".repeat(43)}`,
        }),
      );
    expect(await inApp(() => services.signupMode(projectId))).toBe("open");
    expect((await join("first@example.com")).ok).toBe(true);
    await inApp(() => services.setSignupMode(ensured.value, "closed"));
    expect(await join("second@example.com")).toMatchObject({
      ok: false,
      refusal: "signups_closed",
    });
    await inApp(() => services.setSignupMode(ensured.value, "invite"));
    expect(await join("third@example.com")).toMatchObject({ ok: false, refusal: "not_invited" });
    expect(await inApp(() => services.invite(ensured.value, "first@example.com"))).toMatchObject({
      ok: false,
      refusal: "email_taken",
    });
    expect((await inApp(() => services.invite(ensured.value, "third@example.com"))).ok).toBe(true);
    expect(await inApp(() => services.listInvites(projectId))).toEqual([
      expect.objectContaining({ email: "third@example.com" }),
    ]);
    const joined = await join("third@example.com");
    if (!joined.ok) throw new Error(joined.message);
    expect(await inApp(() => services.listInvites(projectId))).toEqual([]);
    await inApp(() => services.startSession(ensured.value, joined.value.id, "c".repeat(64)));
    await inApp(() => services.startSession(ensured.value, joined.value.id, "d".repeat(64)));
    expect(await inApp(() => services.endAllSessions(projectId, joined.value.id))).toEqual({
      ok: true,
      value: 2,
    });
  });
});

describe("Data API origins", () => {
  it("trusts the hosted app, ready deploys and verified domains of the project only", async () => {
    const { tenant, projectId, data } = await shop();
    const ensured = await inApp(() => data.ensure(projectId));
    if (!ensured.ok) throw new Error(ensured.message);
    await db.execute(
      sql`insert into hosted_apps (workspace_id, project_id, tier, name, status, vercel_project_id, url, address_hash)
          values (${tenant.workspaceId}, ${projectId}, 'code', ${`dlg-shop-${projectId.slice(0, 4)}`}, 'live', 'prj_1',
                  ${`https://dlg-shop-${projectId.slice(0, 4)}.vercel.app`}, ${"a".repeat(64)})`,
    );
    await db.execute(
      sql`insert into studio_deploy_targets (project_id, workspace_id, tier, provider_project_id, provider_project_name)
          values (${projectId}, ${tenant.workspaceId}, 'code', 'prj_own', 'shop-own')`,
    );
    await db.execute(
      sql`insert into studio_deploys (workspace_id, project_id, version_id, version_number, trigger, status, provider_deployment_id, url)
          values (${tenant.workspaceId}, ${projectId}, ${crypto.randomUUID()}, 1, 'manual', 'ready', 'dpl_1', 'https://shop-own.vercel.app')`,
    );
    const synced = await inApp(() =>
      data.syncDomains(projectId, "hosted", [
        { host: "shop.example.com", verified: true },
        { host: "pending.example.com", verified: false },
      ]),
    );
    expect(synced.ok).toBe(true);
    expect(await inApp(() => projectDataOrigins(db, projectId))).toEqual(
      [
        `https://dlg-shop-${projectId.slice(0, 4)}.vercel.app`,
        "https://shop-own.vercel.app",
        "https://shop.example.com",
      ].sort(),
    );
    await inApp(() => data.syncDomains(projectId, "hosted", []));
    expect(await inApp(() => projectDataOrigins(db, projectId))).not.toContain(
      "https://shop.example.com",
    );
  });
});

describe("app analytics", () => {
  it("counts views, daily visitors, pages and errors only while analytics is on", async () => {
    const { tenant, projectId } = await shop();
    const view = (path: string, address: string, error: string | null = null) =>
      recordAppView(db, {
        projectId,
        source: "embed",
        origin: null,
        path,
        address,
        agent: "Mozilla/5.0",
        error,
      });
    expect(await view("/", "198.51.100.1")).toBe(false);
    await inApp(() =>
      saveProjectSettings(
        db,
        { userId: tenant.userId, workspaceId: tenant.workspaceId },
        projectId,
        { analytics: true },
      ),
    );
    expect(await view("/", "198.51.100.1")).toBe(true);
    expect(await view("/", "198.51.100.1")).toBe(true);
    expect(await view("/pricing", "198.51.100.2")).toBe(true);
    expect(await view("/pricing", "198.51.100.2", "TypeError: x is undefined")).toBe(true);
    expect(
      await recordAppView(db, {
        projectId,
        source: "hosted",
        origin: "https://forged.example",
        path: "/",
        address: "198.51.100.3",
        agent: "",
        error: null,
      }),
    ).toBe(false);
    const report = await inApp(() => readAppAnalytics(db, tenant, projectId));
    expect(report?.enabled).toBe(true);
    const today = report?.days.at(-1);
    expect(today).toMatchObject({ views: 3, visitors: 2, errors: 1 });
    expect(report?.pages).toEqual([
      { path: "/", views: 2 },
      { path: "/pricing", views: 1 },
    ]);
    expect(report?.sources).toEqual([{ source: "embed", views: 3 }]);
    expect(report?.errors).toEqual([
      expect.objectContaining({ message: "TypeError: x is undefined", count: 1 }),
    ]);
    const stranger = await inApp(() => createGuestWorkspace(db));
    expect(await inApp(() => readAppAnalytics(db, stranger, projectId))).toBeNull();
  });
});
