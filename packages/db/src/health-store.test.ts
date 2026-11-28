import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { claimProbeSlot, healthSince, recordProbes, type ProbeRow } from "./health-store";
import {
  asAppLogin,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 3_600_000);
}

function row(overrides: Partial<Omit<ProbeRow, "probedAt">> & { probedAt?: Date } = {}): ProbeRow {
  const { probedAt, ...rest } = overrides;
  return {
    provider: "free",
    model: "free-model",
    kind: "text",
    ok: true,
    latencyMs: 420,
    firstTokenMs: 180,
    failure: null,
    detail: null,
    ...rest,
    probedAt: (probedAt ?? new Date()).toISOString(),
  };
}

describe("model health store", () => {
  let harness: Awaited<ReturnType<typeof createTestDb>>;
  let db: TestDb;

  beforeAll(async () => {
    harness = await createTestDb();
    db = harness.db;
  });

  beforeEach(async () => {
    await db.execute(sql`delete from model_health`);
    await db.execute(sql`delete from model_health_slot`);
  });

  afterAll(async () => {
    await harness.client.close();
  });

  const asApp = <T>(fn: (tx: Pick<TestDb, "execute">) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role delegate_app`);
      return fn(tx);
    });

  it("the app role cannot insert into model_health directly", async () => {
    await expectDatabaseError(
      asApp((tx) =>
        tx.execute(
          sql`insert into model_health(provider, model, kind, ok) values ('x','y','text',true)`,
        ),
      ),
      /row-level security|permission denied/,
    );
  });

  it("the app role cannot update or delete model_health rows or touch the slot", async () => {
    await recordProbes(db, [row()]);
    await expectDatabaseError(
      asApp((tx) => tx.execute(sql`update model_health set ok = false`)),
      /permission denied/,
    );
    await expectDatabaseError(
      asApp((tx) => tx.execute(sql`delete from model_health`)),
      /permission denied/,
    );
    await expectDatabaseError(
      asApp((tx) => tx.execute(sql`select * from model_health_slot`)),
      /permission denied/,
    );
  });

  it("record_model_probes stores rows and prunes rows older than 24 hours", async () => {
    await recordProbes(db, [row({ probedAt: hoursAgo(25) })]);
    await recordProbes(db, [row({ probedAt: hoursAgo(1) })]);
    expect(await healthSince(db, hoursAgo(48))).toHaveLength(1);
  });

  it("record_model_probes deletes a row that aged past 24 hours when new rows arrive", async () => {
    await db.execute(
      sql`insert into model_health(provider, model, kind, ok, probed_at)
          values ('free', 'old-model', 'text', true, now() - interval '30 hours')`,
    );
    expect(await recordProbes(db, [row()])).toBe(1);
    const left = await rowsOf(
      z.object({ model: z.string() }),
      db.execute(sql`select model from model_health order by model`),
    );
    expect(left.map((entry) => entry.model)).toEqual(["free-model"]);
  });

  it("record_model_probes refuses more than 64 rows in one call", async () => {
    await expect(
      recordProbes(
        db,
        Array.from({ length: 65 }, () => row()),
      ),
    ).rejects.toThrow(/64/);
  });

  it("the database itself refuses more than 64 rows, even past the TypeScript check", async () => {
    const rows = JSON.stringify(
      Array.from({ length: 65 }, () => ({ provider: "p", model: "m", kind: "text", ok: true })),
    );
    await expectDatabaseError(
      asApp((tx) => tx.execute(sql`select record_model_probes(${rows}::jsonb)`)),
      /at most 64 rows/,
    );
  });

  it("a detail longer than 200 characters is rejected", async () => {
    await expect(recordProbes(db, [row({ detail: "x".repeat(201) })])).rejects.toThrow();
    const rows = JSON.stringify([
      { provider: "p", model: "m", kind: "text", ok: false, detail: "x".repeat(201) },
    ]);
    await expectDatabaseError(
      asApp((tx) => tx.execute(sql`select record_model_probes(${rows}::jsonb)`)),
      /model_health_detail_length/,
    );
  });

  it("record_model_probes refuses a row dated in the future", async () => {
    await expectDatabaseError(
      recordProbes(db, [row({ probedAt: new Date(Date.now() + 60 * 60_000) })]),
      /dated in the future/,
    );
  });

  it("healthSince reads rows back through the app role, newest first", async () => {
    await recordProbes(db, [
      row({ model: "older", probedAt: hoursAgo(2) }),
      row({
        model: "newer",
        kind: "tool",
        ok: false,
        latencyMs: 30_000,
        firstTokenMs: null,
        failure: "timeout",
        detail: "no response within 20000 ms",
        probedAt: hoursAgo(1),
      }),
    ]);
    const found = await healthSince(db, hoursAgo(3));
    expect(found.map((entry) => entry.model)).toEqual(["newer", "older"]);
    expect(found[0]).toMatchObject({
      provider: "free",
      kind: "tool",
      ok: false,
      latencyMs: 30_000,
      firstTokenMs: null,
      failure: "timeout",
      detail: "no response within 20000 ms",
    });
    expect(Date.parse(found[0]?.probedAt ?? "")).toBeGreaterThan(
      Date.parse(hoursAgo(1.1).toISOString()),
    );
    expect(await healthSince(db, hoursAgo(1.5))).toHaveLength(1);
  });

  it("claim_model_probe_slot grants one caller per 10 minutes", async () => {
    const [a, b] = await Promise.all([claimProbeSlot(db, 600), claimProbeSlot(db, 600)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await claimProbeSlot(db, 600)).toBe(false);
  });

  it("claim_model_probe_slot grants the slot again once the window has passed", async () => {
    await db.execute(
      sql`insert into model_health_slot(name, claimed_at) values ('probe', now() - interval '11 minutes')`,
    );
    expect(await claimProbeSlot(db, 600)).toBe(true);
    expect(await claimProbeSlot(db, 600)).toBe(false);
  });

  it("the definer functions are not executable outside the app role", async () => {
    await expectDatabaseError(
      asAppLogin(db, () => db.execute(sql`select claim_model_probe_slot(600)`)),
      /permission denied for function claim_model_probe_slot/,
    );
  });

  it("model_health and model_health_slot force row-level security", async () => {
    const tables = await rowsOf(
      z.object({
        relname: z.string(),
        relrowsecurity: z.boolean(),
        relforcerowsecurity: z.boolean(),
      }),
      db.execute(
        sql`select relname, relrowsecurity, relforcerowsecurity from pg_class
            where relname in ('model_health', 'model_health_slot') and relkind = 'r' order by relname`,
      ),
    );
    expect(tables).toEqual([
      { relname: "model_health", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "model_health_slot", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});
