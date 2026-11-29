import { fillCounts } from "@delegate/studio";
import { specHash } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace, withTenant, type TenantTx } from "./client";
import { createDbHostedAppStore, reportHostedApp } from "./hosted-apps";
import { runs, studioProjects, studioVersions } from "./schema";
import { asAppLogin, createTestDb, type TestDb } from "./testing/pglite";

interface Tenant {
  userId: string;
  workspaceId: string;
}

const DAY_MS = 86_400_000;
let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

const guest = (): Promise<Tenant> => asAppLogin(db, () => createGuestWorkspace(db));
const as = <T>(tenant: Tenant, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));

async function oldKitProject(tenant: Tenant, name: string) {
  const [project] = await as(tenant, (tx) =>
    tx
      .insert(studioProjects)
      .values({ workspaceId: tenant.workspaceId, name, archetype: "landing" })
      .returning(),
  );
  if (project === undefined) throw new Error("project not created");
  const [run] = await db
    .insert(runs)
    .values({
      workspaceId: tenant.workspaceId,
      mission: "studio",
      input: {},
      createdAt: new Date(Date.now() - 91 * DAY_MS),
    })
    .returning();
  const spec = sampleSpec(project.id);
  await as(tenant, (tx) =>
    tx.insert(studioVersions).values({
      projectId: project.id,
      workspaceId: tenant.workspaceId,
      number: 0,
      runId: run?.id ?? "",
      label: "First version",
      spec,
      specHash: specHash(spec),
      outputHash: "b".repeat(64),
      kitVersion: spec.kitVersion,
      mode: "fallback",
      status: "checked",
      blocks: fillCounts(spec),
    }),
  );
  return project;
}

describe("hosted apps and retention", () => {
  it("keeps a hosted app's project and versions through the 90-day sweep", async () => {
    const tenant = await guest();
    const hosted = await oldKitProject(tenant, "Hosted");
    const plain = await oldKitProject(tenant, "Plain");
    const store = createDbHostedAppStore(db, tenant);
    const app = await asAppLogin(db, () =>
      store.create({
        projectId: hosted.id,
        tier: "kit",
        name: "dlg-hosted",
        address: "198.51.100.7",
      }),
    );
    expect(app.app.status).toBe("deploying");
    const [kept] = await db.select().from(studioProjects).where(eq(studioProjects.id, hosted.id));
    expect(kept?.expiresAt).toBeNull();
    for (const id of [hosted.id, plain.id])
      await db
        .update(studioProjects)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(studioProjects.id, id));
    await as(tenant, (tx) => tx.execute(sql`select * from run_retention_sweep()`));
    expect(
      await db.select().from(studioProjects).where(eq(studioProjects.id, hosted.id)),
    ).toHaveLength(1);
    expect(
      await db.select().from(studioVersions).where(eq(studioVersions.projectId, hosted.id)),
    ).toHaveLength(1);
    expect(await db.select().from(studioProjects).where(eq(studioProjects.id, plain.id))).toEqual(
      [],
    );
    expect(await asAppLogin(db, () => store.unhost(app.app.id))).toBe(true);
    const [released] = await db
      .select()
      .from(studioProjects)
      .where(eq(studioProjects.id, hosted.id));
    expect(released?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 80 * DAY_MS);
  });

  it("suspends an app after three distinct reporters and refuses to host it again", async () => {
    const tenant = await guest();
    const project = await oldKitProject(tenant, "Reported");
    const store = createDbHostedAppStore(db, tenant);
    const app = await asAppLogin(db, () =>
      store.create({
        projectId: project.id,
        tier: "kit",
        name: "dlg-reported",
        address: "198.51.100.8",
      }),
    );
    await db.execute(
      sql`update hosted_apps set vercel_project_id = 'prj_r', url = 'https://dlg-reported.vercel.app', status = 'live' where id = ${app.app.id}::uuid`,
    );
    const report = (reporter: string) =>
      asAppLogin(db, () =>
        reportHostedApp(db, { appId: app.app.id, reporter, reason: "phishing" }),
      );
    expect(await report("203.0.113.1")).toMatchObject({ recorded: true, suspended: false });
    expect(await report("203.0.113.1")).toMatchObject({ recorded: false, suspended: false });
    expect(await report("203.0.113.2")).toMatchObject({ recorded: true, suspended: false });
    expect(await report("203.0.113.3")).toMatchObject({
      recorded: true,
      suspended: true,
      vercelProjectId: "prj_r",
    });
    expect((await asAppLogin(db, () => store.byId(app.app.id)))?.app.status).toBe("suspended");
    await expect(asAppLogin(db, () => store.unhost(app.app.id))).rejects.toMatchObject({
      code: "suspended",
    });
  });
});
