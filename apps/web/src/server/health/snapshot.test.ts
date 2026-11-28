import { recordProbes } from "@delegate/db/health";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createHealthSnapshotLoader, HEALTH_SNAPSHOT_TTL_MS } from "./snapshot";

const ON = {
  DATABASE_URL: "postgres://health.test/db",
  NODE_ENV: "development",
  DELEGATE_HEALTH: "1",
};

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await app.db.execute(sql`set session authorization postgres`);
  try {
    await app.db.execute(sql`delete from model_health`);
  } finally {
    await app.db.execute(sql`set session authorization delegate_app_login`);
  }
});

function failedProbe(minutesAgo: number) {
  return {
    provider: "nvidia",
    model: "a",
    kind: "text" as const,
    ok: false,
    latencyMs: 300,
    firstTokenMs: null,
    failure: "unavailable",
    detail: "HTTP 410: gone",
    probedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
}

describe("createHealthSnapshotLoader", () => {
  it("reads nothing while health is switched off", async () => {
    const appGetter = vi.fn(() => Promise.resolve(app));
    const load = createHealthSnapshotLoader({
      app: appGetter,
      env: {
        DATABASE_URL: "postgres://health.test/db",
        NODE_ENV: "production",
        DELEGATE_HEALTH: "0",
      },
    });
    expect(await load()).toBeUndefined();
    expect(appGetter).not.toHaveBeenCalled();
  });

  it("passes undefined without a database or without rows", async () => {
    expect(
      await createHealthSnapshotLoader({
        app: () => Promise.resolve(app),
        env: { ...ON, DATABASE_URL: "" },
      })(),
    ).toBeUndefined();
    expect(
      await createHealthSnapshotLoader({ app: () => Promise.resolve(app), env: ON })(),
    ).toBeUndefined();
  });

  it("builds a snapshot from the last 15 minutes of probes", async () => {
    await recordProbes(app.db, [failedProbe(5), { ...failedProbe(30), model: "b" }]);
    const snapshot = await createHealthSnapshotLoader({
      app: () => Promise.resolve(app),
      env: ON,
    })();
    expect(snapshot?.latest.get("nvidia/a")).toMatchObject({ ok: false, failure: "unavailable" });
    expect(snapshot?.latest.has("nvidia/b")).toBe(false);
  });

  it("caches the snapshot for 60 seconds in the process", async () => {
    let now = Date.now();
    const appGetter = vi.fn(() => Promise.resolve(app));
    const load = createHealthSnapshotLoader({ app: appGetter, env: ON, now: () => now });
    await recordProbes(app.db, [failedProbe(1)]);
    const first = await load();
    await load();
    expect(appGetter).toHaveBeenCalledTimes(1);
    now += HEALTH_SNAPSHOT_TTL_MS + 1;
    const third = await load();
    expect(appGetter).toHaveBeenCalledTimes(2);
    expect(first).toBeDefined();
    expect(third).toBeDefined();
    expect(HEALTH_SNAPSHOT_TTL_MS).toBe(60_000);
  });

  it("a database failure leaves today's routing instead of failing the run", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const load = createHealthSnapshotLoader({
        app: () => Promise.reject(new Error("db down")),
        env: ON,
      });
      expect(await load()).toBeUndefined();
      expect(warned).toHaveBeenCalledTimes(1);
    } finally {
      warned.mockRestore();
    }
  });
});
