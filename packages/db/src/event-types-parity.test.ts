import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { RUN_EVENT_TYPE_PATTERN, RUN_EVENT_TYPES as RUNTIME_EVENT_TYPES } from "@delegate/runtime";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { isRunEventType, RUN_EVENT_TYPE_SQL_PATTERN, RUN_EVENT_TYPES } from "./event-types";
import { createTestDb, migrationsFolder, rowsOf, type TestDb } from "./testing/pglite";

describe("run event types", () => {
  let harness: Awaited<ReturnType<typeof createTestDb>>;
  let db: TestDb;

  beforeAll(async () => {
    harness = await createTestDb();
    db = harness.db;
  });

  afterAll(async () => {
    await harness.client.close();
  });

  const accepts = async (type: string) => {
    const [row] = await rowsOf(
      z.object({ ok: z.boolean() }),
      db.execute(sql`select ${type} ~ ${RUN_EVENT_TYPE_SQL_PATTERN} as ok`),
    );
    return row?.ok === true;
  };

  it("has one list, owned by the runtime, so a new type never needs a second edit", () => {
    expect(RUN_EVENT_TYPES).toBe(RUNTIME_EVENT_TYPES);
    expect(isRunEventType("studio.unit.settled")).toBe(true);
    expect(isRunEventType("studio.exploded")).toBe(false);
  });

  it("uses the same shape rule in Postgres and in the runtime", () => {
    expect(RUN_EVENT_TYPE_SQL_PATTERN).toBe(RUN_EVENT_TYPE_PATTERN.source);
  });

  it("is validated by shape in the database: every runtime type passes without a migration", async () => {
    for (const type of RUNTIME_EVENT_TYPES) expect(await accepts(type), type).toBe(true);
    expect(await accepts("future.feature.happened")).toBe(true);
    for (const type of ["", "run", "Run.created", "run..created", "run.created ", "a.b.c.d.e"])
      expect(await accepts(type), JSON.stringify(type)).toBe(false);
  });

  it("keeps the shape rule as the live constraint after every migration", async () => {
    const [constraint] = await rowsOf(
      z.object({ definition: z.string() }),
      db.execute(
        sql`select pg_get_constraintdef(c.oid) as definition
            from pg_constraint c
            where c.conname = 'run_events_type_known' and c.conrelid = 'run_events'::regclass`,
      ),
    );
    expect(constraint?.definition).toContain("~");
    expect(constraint?.definition).not.toMatch(/\bARRAY\b|\bIN \(|= ANY/i);
  });

  it("is not narrowed again by a later migration that lists event types", () => {
    const later = readdirSync(migrationsFolder)
      .filter((file) => /^\d{4}_.*\.sql$/.test(file) && file > "0010_studio.sql")
      .filter((file) =>
        readFileSync(join(migrationsFolder, file), "utf8").includes("run_events_type_known"),
      );
    expect(later).toEqual([]);
  });
});
