import { readFileSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createGuestWorkspace, withTenant, type GuestWorkspace } from "./client";
import { modelCredentials, studioProjects, workspaces } from "./schema";
import { asAppLogin, createTestDb, migrationsFolder, type TestDb } from "./testing/pglite";

const DAY_MS = 86_400_000;
const MIGRATION = "0026_open_access_retention.sql";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

async function rerunMigration(): Promise<void> {
  const text = readFileSync(join(migrationsFolder, MIGRATION), "utf8");
  for (const statement of text.split("--> statement-breakpoint")) {
    if (statement.trim() !== "") await harness.client.exec(statement);
  }
}

const guest = (): Promise<GuestWorkspace> => asAppLogin(db, () => createGuestWorkspace(db));

async function codeProject(workspaceId: string): Promise<string> {
  const { rows } = await harness.client.query<{ id: string }>(
    "insert into studio_code_projects (workspace_id, name, template_id) values ($1, 'Code', 'vite-react') returning id",
    [workspaceId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("code project not created");
  return id;
}

async function codeExpiry(id: string): Promise<number | undefined> {
  const { rows } = await harness.client.query<{ expires_at: Date | null }>(
    "select expires_at from studio_code_projects where id = $1",
    [id],
  );
  return rows[0]?.expires_at?.getTime();
}

async function onSevenDays(tenant: GuestWorkspace, createdAt: Date): Promise<void> {
  await db
    .update(workspaces)
    .set({ retentionDays: 7, createdAt })
    .where(eq(workspaces.id, tenant.workspaceId));
}

describe("90-day retention for workspaces kept in a browser", () => {
  it("gives a new no-login workspace 90 days and neutral names", async () => {
    const tenant = await guest();
    const [row] = await db
      .select({ retentionDays: workspaces.retentionDays, name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, tenant.workspaceId));
    expect(row).toEqual({ retentionDays: 90, name: "Workspace" });
  });

  it("moves existing workspaces still on 7 days to 90 and leaves shorter explicit ones", async () => {
    const tenant = await guest();
    const shorter = await guest();
    await onSevenDays(tenant, new Date());
    await db
      .update(workspaces)
      .set({ retentionDays: 1 })
      .where(eq(workspaces.id, shorter.workspaceId));
    await rerunMigration();
    const rows = await db
      .select({ id: workspaces.id, retentionDays: workspaces.retentionDays })
      .from(workspaces)
      .where(eq(workspaces.isDemo, true));
    const days = new Map(rows.map((row) => [row.id, row.retentionDays]));
    expect(days.get(tenant.workspaceId)).toBe(90);
    expect(days.get(shorter.workspaceId)).toBe(1);
  });

  it("extends live projects to 90 days from creation and leaves expired ones expired", async () => {
    const tenant = await guest();
    const createdAt = new Date(Date.now() - 3 * DAY_MS);
    await onSevenDays(tenant, createdAt);
    const [live] = await asAppLogin(db, () =>
      withTenant(db, tenant.userId, (tx) =>
        tx
          .insert(studioProjects)
          .values({ workspaceId: tenant.workspaceId, name: "Live", archetype: "landing" })
          .returning(),
      ),
    );
    const [gone] = await asAppLogin(db, () =>
      withTenant(db, tenant.userId, (tx) =>
        tx
          .insert(studioProjects)
          .values({ workspaceId: tenant.workspaceId, name: "Gone", archetype: "landing" })
          .returning(),
      ),
    );
    const code = await codeProject(tenant.workspaceId);
    if (live === undefined || gone === undefined) throw new Error("projects not created");
    const expired = new Date(Date.now() - 1_000);
    await db
      .update(studioProjects)
      .set({ createdAt, expiresAt: new Date(createdAt.getTime() + 7 * DAY_MS) })
      .where(eq(studioProjects.id, live.id));
    await db
      .update(studioProjects)
      .set({ expiresAt: expired })
      .where(eq(studioProjects.id, gone.id));
    await harness.client.query(
      "update studio_code_projects set created_at = $1, expires_at = $2 where id = $3",
      [createdAt.toISOString(), new Date(createdAt.getTime() + 7 * DAY_MS).toISOString(), code],
    );

    await rerunMigration();

    const [liveAfter] = await db
      .select({ expiresAt: studioProjects.expiresAt })
      .from(studioProjects)
      .where(eq(studioProjects.id, live.id));
    const [goneAfter] = await db
      .select({ expiresAt: studioProjects.expiresAt })
      .from(studioProjects)
      .where(eq(studioProjects.id, gone.id));
    const codeAfter = await codeExpiry(code);
    expect(liveAfter?.expiresAt?.getTime()).toBe(createdAt.getTime() + 90 * DAY_MS);
    expect(codeAfter).toBe(createdAt.getTime() + 90 * DAY_MS);
    expect(goneAfter?.expiresAt?.getTime()).toBe(expired.getTime());
  });

  it("keeps saved model keys expiring with their workspace", async () => {
    const tenant = await guest();
    const createdAt = new Date(Math.floor((Date.now() - DAY_MS) / 1_000) * 1_000);
    await onSevenDays(tenant, createdAt);
    const [key] = await asAppLogin(db, () =>
      withTenant(db, tenant.userId, (tx) =>
        tx
          .insert(modelCredentials)
          .values({
            workspaceId: tenant.workspaceId,
            providerId: "anthropic",
            label: "Main",
            ciphertext: "sealed",
            fieldNames: ["apiKey"],
            keyTail: "AbCd",
          })
          .returning(),
      ),
    );
    expect(key?.expiresAt?.getTime()).toBe(createdAt.getTime() + 7 * DAY_MS);
    await rerunMigration();
    const [after] = await db
      .select({ expiresAt: modelCredentials.expiresAt })
      .from(modelCredentials)
      .where(eq(modelCredentials.id, key?.id ?? ""));
    expect(after?.expiresAt?.getTime()).toBe(createdAt.getTime() + 90 * DAY_MS);
  });
});

describe("migration 0026 as an owner without BYPASSRLS", () => {
  const OWNER = "migration_owner_no_bypass";

  function dataStatements(): string[] {
    const statements = readFileSync(join(migrationsFolder, MIGRATION), "utf8")
      .split("--> statement-breakpoint")
      .filter((statement) => statement.trim() !== "");
    const last = statements.findLastIndex((statement) =>
      statement.includes("create_guest_workspace"),
    );
    return statements.slice(last + 1);
  }

  it("moves workspaces still on 7 days to 90 and leaves row-level security forced", async () => {
    const fresh = await createTestDb();
    try {
      const tenant = await asAppLogin(fresh.db, () => createGuestWorkspace(fresh.db));
      await fresh.client.query("update workspaces set retention_days = 7 where id = $1", [
        tenant.workspaceId,
      ]);
      await fresh.client.exec(`
        create role ${OWNER} nosuperuser nobypassrls createrole;
        do $$
        declare t text;
        begin
          for t in select tablename from pg_tables where schemaname = 'public' loop
            execute format('alter table public.%I owner to ${OWNER}', t);
          end loop;
        end
        $$;
      `);
      const statements = dataStatements();
      expect(statements.length).toBeGreaterThan(0);
      await fresh.client.exec(`set session authorization ${OWNER}`);
      try {
        for (const statement of statements) await fresh.client.exec(statement);
      } finally {
        await fresh.client.exec("set session authorization postgres");
      }
      const { rows } = await fresh.client.query<{ retention_days: number }>(
        "select retention_days from workspaces where id = $1",
        [tenant.workspaceId],
      );
      expect(rows[0]?.retention_days).toBe(90);
      const forced = await fresh.client.query<{ relname: string; relforcerowsecurity: boolean }>(
        "select relname, relforcerowsecurity from pg_class where relname in ('workspaces', 'studio_projects', 'studio_code_projects', 'model_credentials') order by relname",
      );
      expect(forced.rows.map((row) => row.relforcerowsecurity)).toEqual([true, true, true, true]);
    } finally {
      await fresh.client.close();
    }
  });

  it("refuses to finish if a workspace is left on 7 days", () => {
    const statements = dataStatements().join("\n");
    expect(statements).toMatch(/raise exception/i);
    expect(statements.indexOf("RAISE EXCEPTION")).toBeLessThan(
      statements.lastIndexOf("FORCE ROW LEVEL SECURITY"),
    );
  });
});
