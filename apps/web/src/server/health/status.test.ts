import { recordProbes } from "@delegate/db/health";
import { TEST_MODELS_CONFIG } from "@delegate/runtime/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createStatusLoader, STATUS_TTL_MS } from "./status";

const DB_ENV = { DATABASE_URL: "postgres://health.test/db" };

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

function probe(ok: boolean, minutesAgo: number) {
  return {
    provider: "fake",
    model: "fake-worker",
    kind: "text" as const,
    ok,
    latencyMs: 300,
    firstTokenMs: ok ? 100 : null,
    failure: ok ? null : "unavailable",
    detail: ok ? null : "HTTP 503: busy",
    probedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
}

describe("createStatusLoader", () => {
  it("summarises the last 24 hours of stored probes", async () => {
    await recordProbes(app.db, [probe(true, 30), probe(false, 10)]);
    const load = createStatusLoader({
      app: () => Promise.resolve(app),
      env: DB_ENV,
      config: TEST_MODELS_CONFIG,
    });
    const result = await load();
    expect(result.state).toBe("ready");
    if (result.state !== "ready") return;
    expect(result.summary.roles.find((role) => role.role === "worker")).toMatchObject({
      probes: 2,
      okProbes: 1,
      checkedAgo: "10 min ago",
    });
  });

  it("shows an empty summary without a database and never connects", async () => {
    const appGetter = vi.fn(() => Promise.resolve(app));
    const result = await createStatusLoader({
      app: appGetter,
      env: {},
      config: TEST_MODELS_CONFIG,
    })();
    expect(result).toMatchObject({ state: "ready", summary: { lastCheckedAt: null } });
    expect(appGetter).not.toHaveBeenCalled();
  });

  it("says the status is unavailable when the read fails and logs no key", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const key = ["nvapi-", "AbC123xyz456"].join("");
    try {
      const result = await createStatusLoader({
        app: () => Promise.reject(new Error(`connect failed for ${key}`)),
        env: DB_ENV,
        config: TEST_MODELS_CONFIG,
      })();
      expect(result).toEqual({ state: "unavailable" });
      expect(warned).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warned.mock.calls)).not.toContain(key);
    } finally {
      warned.mockRestore();
    }
  });

  it("reads the table at most once per minute", async () => {
    let clock = Date.now();
    const appGetter = vi.fn(() => Promise.resolve(app));
    const load = createStatusLoader({
      app: appGetter,
      env: DB_ENV,
      config: TEST_MODELS_CONFIG,
      now: () => clock,
    });
    await load();
    await load();
    expect(appGetter).toHaveBeenCalledTimes(1);
    clock += STATUS_TTL_MS;
    await load();
    expect(appGetter).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed read for the whole minute", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let fail = true;
      const load = createStatusLoader({
        app: () => (fail ? Promise.reject(new Error("down")) : Promise.resolve(app)),
        env: DB_ENV,
        config: TEST_MODELS_CONFIG,
      });
      expect(await load()).toEqual({ state: "unavailable" });
      fail = false;
      expect((await load()).state).toBe("ready");
    } finally {
      warned.mockRestore();
    }
  });
});
