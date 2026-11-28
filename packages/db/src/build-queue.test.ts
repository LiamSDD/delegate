import { CODE_TEMPLATE_IDS } from "@delegate/studio";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  claimBuildSource,
  createDbBuildQueue,
  listBuildQueue,
  listBuildSources,
  releaseBuildSource,
  replaceBuildSource,
  restoreBuildSource,
} from "./build-queue";
import { appendRunEvent, withTenant, type TenantTx } from "./client";
import { buildBatchItems, runs } from "./schema";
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

async function newRun(userId: string, workspaceId: string, mission = "build-batch") {
  const [run] = await as(userId, (tx) =>
    tx.insert(runs).values({ workspaceId, mission, input: {} }).returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

const keys = ["opportunity-o1", "opportunity-o2", "opportunity-o3"];

describe("build batch queue", () => {
  it("assigns positions 1..n once and claims the lowest due position", async () => {
    const batch = await newRun(ids.ownerA, ids.wsA);
    const queue = asAppQueue(ids.ownerA, batch);
    expect(await queue.enqueue(keys)).toBe(3);
    expect(await queue.enqueue(keys)).toBe(0);
    const rows = await as(ids.ownerA, (tx) =>
      tx.select().from(buildBatchItems).orderBy(buildBatchItems.position),
    );
    expect(rows.filter((row) => row.batchRunId === batch).map((row) => row.itemKey)).toEqual(keys);

    const first = await queue.claimNext();
    expect(first).toMatchObject({
      key: "opportunity-o1",
      position: 1,
      status: "claimed",
      attempts: 1,
    });
    const second = await queue.claimNext();
    expect(second?.key).toBe("opportunity-o2");
    await queue.requeue("opportunity-o2", new Date(Date.now() + 3_600_000));
    await queue.markStarted("opportunity-o1", "aaaaaaaa-aaaa-4aaa-8aaa-000000000001");
    expect((await queue.claimNext())?.key).toBe("opportunity-o3");
    expect(await queue.claimNext()).toBeNull();
    await queue.markSettled("opportunity-o3", "expired");
    const after = await as(ids.ownerA, (tx) =>
      tx.select().from(buildBatchItems).orderBy(buildBatchItems.position),
    );
    expect(
      after
        .filter((row) => row.batchRunId === batch)
        .map((row) => [row.itemKey, row.status, row.childRunId]),
    ).toEqual([
      ["opportunity-o1", "started", "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"],
      ["opportunity-o2", "queued", null],
      ["opportunity-o3", "expired", null],
    ]);
  });

  it("refuses another workspace, a viewer, and a run that is not a batch", async () => {
    const batch = await newRun(ids.ownerA, ids.wsA);
    await expectDatabaseError(asAppQueue(ids.ownerB, batch).enqueue(keys), /batch run not found/);
    await expectDatabaseError(asAppQueue(ids.viewerA, batch).enqueue(keys), /batch run not found/);
    const audit = await newRun(ids.ownerA, ids.wsA, "automation-audit");
    await expectDatabaseError(asAppQueue(ids.ownerA, audit).enqueue(keys), /batch run not found/);
    await asAppQueue(ids.ownerA, batch).enqueue(keys);
    await expectDatabaseError(asAppQueue(ids.ownerB, batch).claimNext(), /batch run not found/);
    const seenByB = await as(ids.ownerB, (tx) => tx.select().from(buildBatchItems));
    expect(seenByB.filter((row) => row.batchRunId === batch)).toEqual([]);
  });

  it("refuses more than eight items, repeated keys and bad key shapes", async () => {
    const batch = await newRun(ids.ownerA, ids.wsA);
    const queue = asAppQueue(ids.ownerA, batch);
    const nine = Array.from({ length: 9 }, (_, i) => `k-${String(i)}`);
    await expectDatabaseError(queue.enqueue(nine), /1 to 8 items/);
    await expectDatabaseError(queue.enqueue(["a", "a"]), /repeats/);
    await expectDatabaseError(queue.enqueue(["Not A Key"]), /build_batch_items_key_format/);
  });

  it("lets the app insert queue rows only through the function", async () => {
    const batch = await newRun(ids.ownerA, ids.wsA);
    await expectDatabaseError(
      as(ids.ownerA, (tx) =>
        tx
          .insert(buildBatchItems)
          .values({ workspaceId: ids.wsA, batchRunId: batch, itemKey: "x", position: 1 }),
      ),
      /permission denied/,
    );
  });
});

describe("reading a batch queue", () => {
  it("lists a batch's items in position order for its workspace only", async () => {
    const batch = await newRun(ids.ownerA, ids.wsA);
    const queue = asAppQueue(ids.ownerA, batch);
    await queue.enqueue(["opportunity-b2", "opportunity-b1"]);
    await queue.claimNext();
    const listed = await asApp(() => listBuildQueue(db, ids.ownerA, batch));
    expect(listed.map((entry) => [entry.key, entry.position, entry.status])).toEqual([
      ["opportunity-b2", 1, "claimed"],
      ["opportunity-b1", 2, "queued"],
    ]);
    expect(listed[0]?.nextAttemptAt).toBeInstanceOf(Date);
    expect(await asApp(() => listBuildQueue(db, ids.ownerB, batch))).toEqual([]);
  });
});

describe("the daily sweep", () => {
  const WAIT = {
    type: "policy.decided",
    payload: {
      tool: "build.wait",
      decision: "allow",
      policyId: "build-batch",
      reason: "Waiting for build slots and running builds: 0 settled, 1 still open.",
    },
  } as const;

  async function batch(key: string, options: { waiting: boolean; next?: Date; started?: boolean }) {
    const [row] = await db
      .insert(runs)
      .values({
        workspaceId: ids.wsA,
        mission: "build-batch",
        input: {},
        createdBy: ids.ownerA,
        createdAt: new Date(Date.now() - 10 * 60_000),
      })
      .returning({ id: runs.id });
    if (row === undefined) throw new Error("run not created");
    const queue = asAppQueue(ids.ownerA, row.id);
    await queue.enqueue([key]);
    if (options.next !== undefined) await queue.requeue(key, options.next);
    if (options.started === true) await queue.markStarted(key, row.id);
    await as(ids.ownerA, (tx) =>
      appendRunEvent(tx, {
        runId: row.id,
        workspaceId: ids.wsA,
        ...(options.waiting
          ? WAIT
          : { ...WAIT, payload: { ...WAIT.payload, tool: "build.start_child" } }),
      }),
    );
    return row.id;
  }

  it("wakes a waiting batch only when one of its items is due, and every batch that is not waiting", async () => {
    const later = new Date(Date.now() + 3_600_000);
    const due = await batch("opportunity-d1", { waiting: true });
    const notYet = await batch("opportunity-n1", { waiting: true, next: later });
    const running = await batch("opportunity-r1", { waiting: true, next: later, started: true });
    const lost = await batch("opportunity-x1", { waiting: false, next: later });
    const listed = await asApp(() =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role delegate_app`);
        return rowsOf(
          z.object({ run_id: z.uuid(), user_id: z.uuid(), mission: z.string() }),
          tx.execute(sql`select * from list_stalled_studio_runs(20)`),
        );
      }),
    );
    const ids_ = listed.map((row) => row.run_id);
    expect(ids_).toEqual(expect.arrayContaining([due, running, lost]));
    expect(ids_).not.toContain(notYet);
    expect(listed.find((row) => row.run_id === due)).toEqual({
      run_id: due,
      user_id: ids.ownerA,
      mission: "build-batch",
    });
  });
});

describe("build sources", () => {
  it("returns the first build for a second click and releases only its own claim", async () => {
    const source = await newRun(ids.ownerA, ids.wsA, "automation-audit");
    const claim = {
      workspaceId: ids.wsA,
      sourceRunId: source,
      sourceKey: "opportunity-o1",
      runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000001",
      projectId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000002",
      templateId: "vite-react",
    };
    expect(await asApp(() => claimBuildSource(db, ids.ownerA, claim))).toEqual({ claimed: true });
    const again = await asApp(() =>
      claimBuildSource(db, ids.ownerA, {
        ...claim,
        runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000003",
        projectId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000004",
      }),
    );
    expect(again).toEqual({
      claimed: false,
      existing: {
        sourceKey: "opportunity-o1",
        runId: claim.runId,
        projectId: claim.projectId,
        templateId: "vite-react",
      },
    });
    await asApp(() =>
      releaseBuildSource(db, ids.ownerA, {
        ...claim,
        runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000003",
      }),
    );
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toHaveLength(1);
    expect(await asApp(() => listBuildSources(db, ids.ownerB, source))).toEqual([]);
    await asApp(() => releaseBuildSource(db, ids.ownerA, claim));
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toEqual([]);
  });

  it("replaces only the claim of the run it names, and only when that claim is old enough", async () => {
    const source = await newRun(ids.ownerA, ids.wsA, "automation-audit");
    const first = {
      workspaceId: ids.wsA,
      sourceRunId: source,
      sourceKey: "opportunity-o2",
      runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000011",
      projectId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000012",
      templateId: "vite-react",
    };
    const second = {
      ...first,
      runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000013",
      projectId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000014",
      templateId: "next-app",
    };
    await asApp(() => claimBuildSource(db, ids.ownerA, first));
    const existing = {
      sourceKey: first.sourceKey,
      runId: first.runId,
      projectId: first.projectId,
      templateId: first.templateId,
    };
    expect(
      await asApp(() =>
        replaceBuildSource(db, ids.ownerA, second, {
          runId: first.runId,
          claimedBefore: new Date(Date.now() - 60_000),
        }),
      ),
    ).toEqual({ claimed: false, existing });
    expect(
      await asApp(() =>
        replaceBuildSource(db, ids.ownerA, second, { runId: second.runId, claimedBefore: null }),
      ),
    ).toEqual({ claimed: false, existing });
    const replaced = await asApp(() =>
      replaceBuildSource(db, ids.ownerA, second, { runId: first.runId, claimedBefore: null }),
    );
    expect(replaced).toEqual({
      claimed: true,
      previous: { ...first, createdAt: expect.any(Date) as Date },
    });
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toEqual([
      {
        sourceKey: second.sourceKey,
        runId: second.runId,
        projectId: second.projectId,
        templateId: second.templateId,
      },
    ]);
    const previous = replaced.claimed ? replaced.previous : null;
    if (previous === null) throw new Error("not replaced");
    await asApp(() =>
      restoreBuildSource(db, ids.ownerA, { ...second, runId: first.runId }, previous),
    );
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toHaveLength(1);
    expect((await asApp(() => listBuildSources(db, ids.ownerA, source)))[0]?.runId).toBe(
      second.runId,
    );
    await asApp(() => restoreBuildSource(db, ids.ownerA, second, previous));
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toEqual([existing]);
    await expectDatabaseError(
      asApp(() =>
        replaceBuildSource(
          db,
          ids.ownerB,
          { ...first, runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000015" },
          { runId: second.runId, claimedBefore: null },
        ),
      ),
      /row-level security/,
    );
    expect(await asApp(() => listBuildSources(db, ids.ownerA, source))).toHaveLength(1);
  });

  it("refuses a claim on another workspace's run", async () => {
    const source = await newRun(ids.ownerA, ids.wsA, "automation-audit");
    await expectDatabaseError(
      asApp(() =>
        claimBuildSource(db, ids.ownerB, {
          workspaceId: ids.wsA,
          sourceRunId: source,
          sourceKey: "opportunity-o1",
          runId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000005",
          projectId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000006",
          templateId: "vite-react",
        }),
      ),
      /row-level security/,
    );
  });
});

describe("code template constraint", () => {
  it("accepts exactly the template ids the contracts list", async () => {
    const rows = await rowsOf(
      z.object({ name: z.string(), definition: z.string() }),
      db.execute(
        sql`select conname as name, pg_get_constraintdef(oid) as definition from pg_constraint where conname in ('studio_code_projects_template_known', 'studio_code_versions_template_known')`,
      ),
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const listed = [...row.definition.matchAll(/'([a-z-]+)'::text/g)].map((match) => match[1]);
      expect(listed.sort(), row.name).toEqual([...CODE_TEMPLATE_IDS].sort());
    }
  });
});

function asApp<T>(fn: () => Promise<T>): Promise<T> {
  return asAppLogin(db, fn);
}

function asAppQueue(userId: string, batchRunId: string) {
  const queue = createDbBuildQueue(db, userId, batchRunId);
  return {
    enqueue: (list: readonly string[]) => asApp(() => queue.enqueue(list)),
    claimNext: () => asApp(() => queue.claimNext()),
    requeue: (key: string, at: Date) => asApp(() => queue.requeue(key, at)),
    markStarted: (key: string, child: string) => asApp(() => queue.markStarted(key, child)),
    markSettled: (key: string, status: "verified" | "partial" | "failed" | "expired") =>
      asApp(() => queue.markSettled(key, status)),
  };
}
