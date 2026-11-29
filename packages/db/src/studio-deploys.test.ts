import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace, withTenant } from "./client";
import { studioProjects } from "./schema";
import { createDbDeployStore } from "./studio-deploys";
import { asAppLogin, createTestDb, databaseErrorMessage, type TestDb } from "./testing/pglite";

interface Tenant {
  userId: string;
  workspaceId: string;
}

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
}, 120_000);

afterAll(async () => {
  await harness.client.close();
});

const guest = (): Promise<Tenant> => asAppLogin(db, () => createGuestWorkspace(db));
const inApp = <T>(fn: () => Promise<T>) => asAppLogin(db, fn);
const store = (tenant: Tenant) => createDbDeployStore(db, tenant);

async function kitProject(tenant: Tenant): Promise<string> {
  const [project] = await inApp(() =>
    withTenant(db, tenant.userId, (tx) =>
      tx
        .insert(studioProjects)
        .values({ workspaceId: tenant.workspaceId, name: "Paws of Leeds", archetype: "landing" })
        .returning({ id: studioProjects.id }),
    ),
  );
  if (project === undefined) throw new Error("project not created");
  return project.id;
}

const CONNECTION = {
  ciphertext: "sealed-token-bytes",
  keyTail: "wxyz",
  accountId: "user_1",
  accountName: "Sam Rivers",
  username: "sam",
  teamId: "team_1",
  teamName: "Sam's projects",
};

describe("project deploys", () => {
  it("keeps the sealed token out of every column the app role can read", async () => {
    const tenant = await guest();
    const saved = await inApp(() => store(tenant).saveConnection(CONNECTION));
    expect(saved).toMatchObject({ accountName: "Sam Rivers", teamName: "Sam's projects" });
    expect(JSON.stringify(saved)).not.toContain("sealed-token-bytes");
    const direct = await inApp(() =>
      withTenant(db, tenant.userId, (tx) =>
        tx.execute(sql`select ciphertext from hosting_connections`),
      ).catch((error: unknown) => databaseErrorMessage(error)),
    );
    expect(String(direct)).toContain("permission denied");
    expect(await inApp(() => store(tenant).sealedToken())).toBe("sealed-token-bytes");
    const other = await guest();
    expect(await inApp(() => store(other).connection())).toBeNull();
    expect(await inApp(() => store(other).sealedToken())).toBeNull();
    expect(await inApp(() => store(tenant).removeConnection())).toBe(true);
    expect(await inApp(() => store(tenant).connection())).toBeNull();
  });

  it("records history, isolates workspaces, deploys once per auto version and erases with the workspace", async () => {
    const tenant = await guest();
    const projectId = await kitProject(tenant);
    const versionId = crypto.randomUUID();
    const deploys = store(tenant);
    await inApp(() => deploys.saveConnection(CONNECTION));
    await inApp(() => deploys.ensureTarget(projectId, "kit"));
    await inApp(() => deploys.linkTarget(projectId, "prj_1", "paws-of-leeds-1a2b3c4d"));
    const first = await inApp(() =>
      deploys.createDeploy({ projectId, versionId, versionNumber: 2, trigger: "auto" }),
    );
    const again = await inApp(() =>
      deploys.createDeploy({ projectId, versionId, versionNumber: 2, trigger: "auto" }),
    );
    expect(first?.status).toBe("uploading");
    expect(again).toBeNull();
    if (first === null) throw new Error("deploy not created");
    const ready = await inApp(() =>
      deploys.updateDeploy(first.id, {
        status: "ready",
        deploymentId: "dpl_1",
        url: "https://paws-of-leeds-1a2b3c4d.vercel.app",
      }),
    );
    expect(ready).toMatchObject({ status: "ready", deploymentId: "dpl_1" });
    const manual = await inApp(() =>
      deploys.createDeploy({ projectId, versionId, versionNumber: 2, trigger: "manual" }),
    );
    expect(manual).not.toBeNull();
    expect(await inApp(() => deploys.listDeploys(projectId, 10))).toHaveLength(2);
    const other = await guest();
    expect(await inApp(() => store(other).listDeploys(projectId, 10))).toEqual([]);
    await expect(inApp(() => store(other).ensureTarget(projectId, "kit"))).rejects.toThrow(
      /not in this workspace/,
    );
    await inApp(() =>
      withTenant(db, tenant.userId, (tx) =>
        tx.execute(sql`select delete_workspace_data(${tenant.workspaceId})`),
      ),
    );
    expect(await inApp(() => deploys.target(projectId))).toBeNull();
    expect(await inApp(() => deploys.connection())).toBeNull();
    expect(await inApp(() => deploys.listDeploys(projectId, 10))).toEqual([]);
  });
});
