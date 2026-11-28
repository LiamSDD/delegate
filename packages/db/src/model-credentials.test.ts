import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createGuestWorkspace, withTenant, type GuestWorkspace, type TenantTx } from "./client";
import {
  modelCredentials,
  modelRoleAssignments,
  modelSettings,
  modelSpend,
  recordModelSpendSql,
  workspaces,
} from "./schema";
import { seedMember, seedUser, seedWorkspaceContent } from "./testing/fixtures";
import {
  asAppLogin,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
const ids = { ownerA: "", viewerA: "", ownerB: "", wsA: "", wsB: "" };

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
  const ownerA = await seedUser(db, "owner-a");
  const viewerA = await seedUser(db, "viewer-a");
  const ownerB = await seedUser(db, "owner-b");
  const a = await seedWorkspaceContent(db, "a", ownerA.id);
  const b = await seedWorkspaceContent(db, "b", ownerB.id);
  await seedMember(db, a.workspace.id, ownerA.id, "owner");
  await seedMember(db, a.workspace.id, viewerA.id, "viewer");
  await seedMember(db, b.workspace.id, ownerB.id, "owner");
  Object.assign(ids, {
    ownerA: ownerA.id,
    viewerA: viewerA.id,
    ownerB: ownerB.id,
    wsA: a.workspace.id,
    wsB: b.workspace.id,
  });
});

afterAll(async () => {
  await harness.client.close();
});

const as = <T>(userId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, userId, fn));

const credential = (workspaceId: string, label = "Main") => ({
  workspaceId,
  providerId: "anthropic",
  label,
  ciphertext: "sealed",
  fieldNames: ["apiKey"],
  keyTail: "AbCd",
});

describe("model_credentials", () => {
  it("a workspace reads only its own credentials", async () => {
    await as(ids.ownerA, (tx) => tx.insert(modelCredentials).values(credential(ids.wsA)));
    await as(ids.ownerB, (tx) => tx.insert(modelCredentials).values(credential(ids.wsB)));
    const seenByA = await as(ids.ownerA, (tx) => tx.select().from(modelCredentials));
    expect(seenByA.map((row) => row.workspaceId)).toEqual([ids.wsA]);
    expect(seenByA[0]).toMatchObject({ createdBy: ids.ownerA, expiresAt: null });
    const seenByViewer = await as(ids.viewerA, (tx) => tx.select().from(modelCredentials));
    expect(seenByViewer).toHaveLength(1);
  });

  it("a member who is not admin cannot insert a credential", async () => {
    await expectDatabaseError(
      as(ids.viewerA, (tx) => tx.insert(modelCredentials).values(credential(ids.wsA, "Viewer"))),
      /row-level security/,
    );
    await expectDatabaseError(
      as(ids.ownerA, (tx) => tx.insert(modelCredentials).values(credential(ids.wsB, "Cross"))),
      /row-level security/,
    );
  });

  it("guest credentials expire with the guest workspace", async () => {
    const guest: GuestWorkspace = await asAppLogin(db, () => createGuestWorkspace(db));
    await db
      .update(workspaces)
      .set({ createdAt: new Date("2026-11-28T09:00:00Z") })
      .where(eq(workspaces.id, guest.workspaceId));
    const [row] = await as(guest.userId, (tx) =>
      tx
        .insert(modelCredentials)
        .values({ ...credential(guest.workspaceId), expiresAt: null })
        .returning(),
    );
    expect(row?.expiresAt?.toISOString()).toBe("2026-12-05T09:00:00.000Z");
  });

  it("hides an expired guest credential", async () => {
    const guest: GuestWorkspace = await asAppLogin(db, () => createGuestWorkspace(db));
    await db
      .update(workspaces)
      .set({ createdAt: new Date("2020-01-01T00:00:00Z") })
      .where(eq(workspaces.id, guest.workspaceId));
    await as(guest.userId, (tx) =>
      tx.insert(modelCredentials).values(credential(guest.workspaceId)),
    );
    expect(await as(guest.userId, (tx) => tx.select().from(modelCredentials))).toEqual([]);
  });

  it("deleting a credential removes its role assignments", async () => {
    const [cred] = await as(ids.ownerA, (tx) =>
      tx.insert(modelCredentials).values(credential(ids.wsA, "Cascade")).returning(),
    );
    if (cred === undefined) throw new Error("no credential");
    await as(ids.ownerA, (tx) =>
      tx.insert(modelRoleAssignments).values({
        workspaceId: ids.wsA,
        role: "planner",
        position: 0,
        credentialId: cred.id,
        model: "claude-opus-5-5",
      }),
    );
    await as(ids.ownerA, (tx) =>
      tx.delete(modelCredentials).where(eq(modelCredentials.id, cred.id)),
    );
    expect(await as(ids.ownerA, (tx) => tx.select().from(modelRoleAssignments))).toEqual([]);
  });

  it("keeps an optional effort per assignment and refuses an unknown level", async () => {
    const [cred] = await as(ids.ownerA, (tx) =>
      tx.insert(modelCredentials).values(credential(ids.wsA, "Effort")).returning(),
    );
    if (cred === undefined) throw new Error("no credential");
    await as(ids.ownerA, (tx) =>
      tx.insert(modelRoleAssignments).values([
        {
          workspaceId: ids.wsA,
          role: "planner",
          position: 0,
          credentialId: cred.id,
          model: "claude-opus-5-5",
          effort: "xhigh",
        },
        {
          workspaceId: ids.wsA,
          role: "worker",
          position: 0,
          credentialId: cred.id,
          model: "claude-opus-5-5",
        },
      ]),
    );
    const rows = await as(ids.ownerA, (tx) =>
      tx
        .select({ role: modelRoleAssignments.role, effort: modelRoleAssignments.effort })
        .from(modelRoleAssignments)
        .where(eq(modelRoleAssignments.credentialId, cred.id))
        .orderBy(modelRoleAssignments.role),
    );
    expect(rows).toEqual([
      { role: "planner", effort: "xhigh" },
      { role: "worker", effort: null },
    ]);
    for (const effort of ["low", "medium", "high", "max"] as const)
      await as(ids.ownerA, (tx) =>
        tx
          .update(modelRoleAssignments)
          .set({ effort })
          .where(eq(modelRoleAssignments.credentialId, cred.id)),
      );
    await expectDatabaseError(
      db.execute(
        sql`update model_role_assignments set effort = 'turbo' where credential_id = ${cred.id}`,
      ),
      /model_role_assignments_effort/,
    );
    await as(ids.ownerA, (tx) =>
      tx.delete(modelCredentials).where(eq(modelCredentials.id, cred.id)),
    );
  });

  it("refuses an assignment that points at another workspace's credential", async () => {
    const [foreign] = await as(ids.ownerB, (tx) =>
      tx.select({ id: modelCredentials.id }).from(modelCredentials),
    );
    await expectDatabaseError(
      as(ids.ownerA, (tx) =>
        tx.insert(modelRoleAssignments).values({
          workspaceId: ids.wsA,
          role: "worker",
          position: 0,
          credentialId: foreign?.id ?? "",
          model: "m",
        }),
      ),
      /another workspace/,
    );
  });
});

describe("model_settings and model_spend", () => {
  const recordSpend = async (
    userId: string,
    ws: string,
    month: string,
    micro: number,
    tokens: number,
  ) =>
    (
      await as(userId, (tx) =>
        rowsOf(
          z.object({ total: z.coerce.number() }),
          tx.execute(recordModelSpendSql(ws, month, micro, tokens)),
        ),
      )
    )[0]?.total;

  it("record_model_spend accumulates per month", async () => {
    expect(await recordSpend(ids.ownerA, ids.wsA, "2026-11-01", 1_500_000, 10_000)).toBe(1_500_000);
    expect(await recordSpend(ids.ownerA, ids.wsA, "2026-11-17", 700_000, 4_000)).toBe(2_200_000);
    expect(await recordSpend(ids.ownerA, ids.wsA, "2026-12-02", 100, 1)).toBe(100);
    const rows = await as(ids.ownerA, (tx) => tx.select().from(modelSpend));
    expect(rows.map((row) => [row.month, row.microUsd, row.tokens])).toEqual([
      ["2026-11-01", 2_200_000, 14_000],
      ["2026-12-01", 100, 1],
    ]);
  });

  it("settles a run's spend once", async () => {
    const runId = "7f1c0f9e-1111-4111-8111-000000000001";
    const settle = () =>
      as(ids.ownerA, (tx) =>
        rowsOf(
          z.object({ total: z.coerce.number() }),
          tx.execute(recordModelSpendSql(ids.wsA, "2027-01-05", 1_200_000, 900, runId)),
        ),
      );
    expect((await settle())[0]?.total).toBe(1_200_000);
    expect((await settle())[0]?.total).toBe(1_200_000);
  });

  it("refuses spend for another workspace, negative spend and direct writes", async () => {
    await expectDatabaseError(recordSpend(ids.ownerA, ids.wsB, "2026-11-01", 1, 1), /not found/);
    await expectDatabaseError(recordSpend(ids.viewerA, ids.wsA, "2026-11-01", 1, 1), /not found/);
    await expectDatabaseError(recordSpend(ids.ownerA, ids.wsA, "2026-11-01", -1, 0), /negative/);
    await expectDatabaseError(
      as(ids.ownerA, (tx) =>
        tx.insert(modelSpend).values({ workspaceId: ids.wsA, month: "2026-10-01", microUsd: 0 }),
      ),
      /permission denied/,
    );
  });

  it("settings default to the spec caps and reject a run cap above the month cap", async () => {
    const [row] = await as(ids.ownerA, (tx) =>
      tx.insert(modelSettings).values({ workspaceId: ids.wsA }).returning(),
    );
    expect(row).toMatchObject({
      fallbackToFree: false,
      useFreeModels: false,
      runCapMicroUsd: 2_000_000,
      monthCapMicroUsd: 20_000_000,
      unpricedTokenCap: 300_000,
    });
    await expectDatabaseError(
      as(ids.ownerA, (tx) =>
        tx
          .update(modelSettings)
          .set({ runCapMicroUsd: 30_000_000 })
          .where(eq(modelSettings.workspaceId, ids.wsA)),
      ),
      /model_settings_run_within_month/,
    );
    await expectDatabaseError(
      as(ids.viewerA, (tx) =>
        tx
          .update(modelSettings)
          .set({ fallbackToFree: false })
          .where(sql`true`)
          .returning(),
      ).then((rows) => {
        if (rows.length === 0) throw new Error("row-level security hid the row");
      }),
      /row-level security/,
    );
  });
});
