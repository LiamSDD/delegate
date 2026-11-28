import { modelSpend, withTenant } from "@delegate/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { settleRunSpend } from "./model-spend";
import { resolveGuest } from "./session";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

describe("settleRunSpend", () => {
  it("spend is settled once per run", async () => {
    const { session } = await resolveGuest(app, undefined, "s".repeat(32));
    const at = new Date("2026-11-28T10:00:00Z");
    const settle = (runId: string, microUsd: number) =>
      settleRunSpend({ app }, { ...session, runId, microUsd, tokens: 1000, at });
    const first = "11111111-1111-4111-8111-111111111111";
    expect(await settle(first, 1_200_000)).toBe(1_200_000);
    expect(await settle(first, 1_200_000)).toBe(1_200_000);
    expect(await settle("22222222-2222-4222-8222-222222222222", 300_000.4)).toBe(1_500_000);
    const rows = await withTenant(app.db, session.userId, (tx) => tx.select().from(modelSpend));
    expect(rows.map((row) => [row.month, row.microUsd, row.tokens])).toEqual([
      ["2026-11-01", 1_500_000, 2000],
    ]);
  });
});
