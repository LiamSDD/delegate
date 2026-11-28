import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createGuestWorkspace, withTenant, type GuestWorkspace, type TenantTx } from "./client";
import {
  modelCredentials,
  modelRoleAssignments,
  modelSettings,
  modelSpend,
  modelSpendRuns,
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
const ids = { ownerA: "", viewerA: "", ownerB: "", wsA: "", wsB: "", runA: "", runB: "" };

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
    runA: a.run.id,
    runB: b.run.id,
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

  it("credentials in a no-login workspace expire with it, 90 days after it was created", async () => {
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
    expect(row?.expiresAt?.toISOString()).toBe("2027-02-26T09:00:00.000Z");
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

  it("settling a run again with the same total charges it once", async () => {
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

  it("settles a run cumulatively: a later total adds only what the run spent since", async () => {
    const runId = "7f1c0f9e-3333-4333-8333-000000000003";
    const settle = async (month: string, micro: number, tokens: number) =>
      (
        await as(ids.ownerA, (tx) =>
          rowsOf(
            z.object({ total: z.coerce.number() }),
            tx.execute(recordModelSpendSql(ids.wsA, month, micro, tokens, runId)),
          ),
        )
      )[0]?.total;
    expect(await settle("2027-05-04", 30_000, 200)).toBe(30_000);
    expect(await settle("2027-05-09", 1_930_000, 9_000)).toBe(1_930_000);
    expect(await settle("2027-05-09", 1_930_000, 9_000)).toBe(1_930_000);
    expect(await settle("2027-05-10", 900_000, 100)).toBe(1_930_000);
    expect(await settle("2027-06-01", 2_000_000, 9_500)).toBe(70_000);
    const months = await as(ids.ownerA, (tx) =>
      tx
        .select()
        .from(modelSpend)
        .where(
          and(
            eq(modelSpend.workspaceId, ids.wsA),
            sql`${modelSpend.month} in ('2027-05-01', '2027-06-01')`,
          ),
        ),
    );
    expect(months.map((row) => [row.month, row.microUsd, row.tokens]).sort()).toEqual([
      ["2027-05-01", 1_930_000, 9_000],
      ["2027-06-01", 70_000, 500],
    ]);
    const [settled] = await as(ids.ownerA, (tx) =>
      tx.select().from(modelSpendRuns).where(eq(modelSpendRuns.runId, runId)),
    );
    expect(settled).toMatchObject({ microUsd: 2_000_000, tokens: 9_500, month: "2027-05-01" });
  });

  it("a run id another workspace settled first is never raised by this one", async () => {
    const chatAnswer = "7f1c0f9e-4444-4444-8444-000000000004";
    const settle = async (userId: string, workspaceId: string, micro: number) =>
      (
        await as(userId, (tx) =>
          rowsOf(
            z.object({ total: z.coerce.number() }),
            tx.execute(recordModelSpendSql(workspaceId, "2027-07-02", micro, 10, chatAnswer)),
          ),
        )
      )[0]?.total;
    expect(await settle(ids.ownerB, ids.wsB, 500)).toBe(500);
    expect(await settle(ids.ownerA, ids.wsA, 900)).toBe(0);
    const [settled] = await as(ids.ownerB, (tx) =>
      tx.select().from(modelSpendRuns).where(eq(modelSpendRuns.runId, chatAnswer)),
    );
    expect(settled).toMatchObject({ workspaceId: ids.wsB, microUsd: 500, tokens: 10 });
  });

  it("refuses to settle a run id that belongs to another workspace", async () => {
    const settle = (userId: string, workspaceId: string, runId: string, micro: number) =>
      as(userId, (tx) =>
        rowsOf(
          z.object({ total: z.coerce.number() }),
          tx.execute(recordModelSpendSql(workspaceId, "2027-03-02", micro, 10, runId)),
        ),
      );
    await expectDatabaseError(settle(ids.ownerA, ids.wsA, ids.runB, 5), /another workspace/);
    expect((await settle(ids.ownerB, ids.wsB, ids.runB, 700))[0]?.total).toBe(700);
    expect((await settle(ids.ownerA, ids.wsA, ids.runA, 300))[0]?.total).toBe(300);
    const chatAnswer = "7f1c0f9e-2222-4222-8222-000000000002";
    expect((await settle(ids.ownerA, ids.wsA, chatAnswer, 20))[0]?.total).toBe(320);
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
