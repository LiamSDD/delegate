import { randomBytes } from "node:crypto";

import { fillCounts } from "@delegate/studio";
import { specHash } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createGuestWorkspace, withTenant, type TenantTx } from "../client";
import { runs, studioProjects, studioVersions } from "../schema";
import { PUBLIC_READER_ROLE } from "../studio-public";
import { asAppLogin, asSessionRole, createTestDb, rowsOf, type TestDb } from "../testing/pglite";
import {
  createSkill,
  deleteSkill,
  deleteStudioProject,
  exportWorkspaceStudio,
  getProjectSettings,
  getWorkspaceProfile,
  listBookmarks,
  listSkills,
  pageViews,
  recordLinkAccess,
  removeBookmark,
  saveProjectSettings,
  saveWorkspaceProfile,
  setBookmark,
  SkillConflictError,
  updateSkill,
  type SettingsTenant,
} from "./index";

const SITE_LOGIN = "delegate_settings_site_test";
const HASH = "d".repeat(64);

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
  await db.execute(sql.raw(`create role ${SITE_LOGIN} login`));
  await db.execute(sql.raw(`grant ${PUBLIC_READER_ROLE} to ${SITE_LOGIN}`));
}, 120_000);

afterAll(async () => {
  await harness.client.close();
});

const guest = (): Promise<SettingsTenant> => asAppLogin(db, () => createGuestWorkspace(db));

const as = <T>(tenant: SettingsTenant, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));

const app = <T>(fn: () => Promise<T>): Promise<T> => asAppLogin(db, fn);

async function newRun(tenant: SettingsTenant, mission: string): Promise<string> {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: tenant.workspaceId, mission, input: {} })
      .returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

async function seedProject(tenant: SettingsTenant) {
  const [project] = await as(tenant, (tx) =>
    tx
      .insert(studioProjects)
      .values({ workspaceId: tenant.workspaceId, name: "Paws of Leeds", archetype: "landing" })
      .returning(),
  );
  if (project === undefined) throw new Error("project not created");
  const runId = await newRun(tenant, "studio");
  const spec = sampleSpec(project.id);
  const [version] = await as(tenant, (tx) =>
    tx
      .insert(studioVersions)
      .values({
        projectId: project.id,
        workspaceId: tenant.workspaceId,
        number: 0,
        runId,
        label: "First version",
        spec,
        specHash: specHash(spec),
        outputHash: HASH,
        kitVersion: spec.kitVersion,
        mode: "fallback",
        status: "checked",
        blocks: fillCounts(spec),
      })
      .returning(),
  );
  if (version === undefined) throw new Error("version not created");
  return { projectId: project.id, versionId: version.id };
}

async function seedPublicLink(
  tenant: SettingsTenant,
  target: { projectId: string; versionId: string },
): Promise<string> {
  const runId = await newRun(tenant, "studio-public");
  const slug = randomBytes(16).toString("base64url").slice(0, 22);
  await db.execute(sql`
    insert into studio_public_links
      (project_id, workspace_id, version_id, slug, spec_hash, output_hash, kit_version, run_id,
       scanner_version, guest_subject, address_hash, expires_at)
    values (${target.projectId}::uuid, ${tenant.workspaceId}::uuid, ${target.versionId}::uuid, ${slug},
            ${HASH}, ${HASH}, '1.0.0', ${runId}::uuid, '1.0.0', gen_random_uuid(), ${HASH},
            now() + interval '24 hours')`);
  return slug;
}

async function count(table: string, column: string, id: string): Promise<number> {
  const [row] = await rowsOf(
    z.object({ n: z.coerce.number() }),
    db.execute(
      sql`select count(*) as n from ${sql.identifier(table)} where ${sql.identifier(column)} = ${id}::uuid`,
    ),
  );
  return row?.n ?? -1;
}

describe("migration 0039: project settings", () => {
  it("saves and reloads settings, including a rename, with defaults before the first save", async () => {
    const owner = await guest();
    const { projectId } = await seedProject(owner);
    expect(await app(() => getProjectSettings(db, owner, projectId))).toMatchObject({
      projectId,
      tier: "kit",
      description: "",
      category: "other",
      instructions: "",
      linkVisibility: "anyone",
      analytics: false,
      updatedAt: null,
    });
    const saved = await app(() =>
      saveProjectSettings(db, owner, projectId, {
        name: "Leeds dog walks",
        description: "Bookings for a dog-walking business",
        category: "business",
        instructions: "Write in British English.",
      }),
    );
    expect(saved).toMatchObject({
      name: "Leeds dog walks",
      category: "business",
      instructions: "Write in British English.",
    });
    await app(() => saveProjectSettings(db, owner, projectId, { analytics: true }));
    const reloaded = await app(() => getProjectSettings(db, owner, projectId));
    expect(reloaded).toMatchObject({
      name: "Leeds dog walks",
      description: "Bookings for a dog-walking business",
      instructions: "Write in British English.",
      analytics: true,
    });
    expect(reloaded?.updatedAt).toBeInstanceOf(Date);
    const stranger = await guest();
    expect(await app(() => getProjectSettings(db, stranger, projectId))).toBeNull();
    expect(
      await app(() => saveProjectSettings(db, stranger, projectId, { instructions: "x" })),
    ).toBeNull();
  });
});

describe("migration 0039: page views and link visibility", () => {
  it("counts a view per day only when analytics are on, and stores nothing about the visitor", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const slug = await seedPublicLink(owner, target);
    expect(await app(() => recordLinkAccess(db, slug, true))).toEqual({
      visible: true,
      counted: false,
    });
    expect(await app(() => pageViews(db, owner, target.projectId, 30))).toEqual([]);
    await app(() => saveProjectSettings(db, owner, target.projectId, { analytics: true }));
    expect(await app(() => recordLinkAccess(db, slug, true))).toEqual({
      visible: true,
      counted: true,
    });
    const fromReader = await asSessionRole(db, SITE_LOGIN, () =>
      rowsOf(
        z.object({ visible: z.boolean(), counted: z.boolean() }),
        db.execute(sql`select * from studio_link_access(${slug}, true)`),
      ),
    );
    expect(fromReader).toEqual([{ visible: true, counted: true }]);
    expect(await app(() => recordLinkAccess(db, slug, false))).toEqual({
      visible: true,
      counted: false,
    });
    const views = await app(() => pageViews(db, owner, target.projectId, 30));
    expect(views).toHaveLength(1);
    expect(views[0]?.views).toBe(2);
    expect(views[0]?.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const stranger = await guest();
    expect(await app(() => pageViews(db, stranger, target.projectId, 30))).toEqual([]);
    const columns = await rowsOf(
      z.object({ column_name: z.string() }),
      db.execute(
        sql`select column_name from information_schema.columns
            where table_name = 'studio_page_views' order by column_name`,
      ),
    );
    expect(columns.map((row) => row.column_name)).toEqual([
      "day",
      "project_id",
      "views",
      "workspace_id",
    ]);
  });

  it("stops counting when analytics are switched off and hides a paused link", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const slug = await seedPublicLink(owner, target);
    await app(() => saveProjectSettings(db, owner, target.projectId, { analytics: true }));
    await app(() => recordLinkAccess(db, slug, true));
    await app(() => saveProjectSettings(db, owner, target.projectId, { analytics: false }));
    expect(await app(() => recordLinkAccess(db, slug, true))).toEqual({
      visible: true,
      counted: false,
    });
    expect((await app(() => pageViews(db, owner, target.projectId, 30)))[0]?.views).toBe(1);
    await app(() => saveProjectSettings(db, owner, target.projectId, { linkVisibility: "paused" }));
    expect(await app(() => recordLinkAccess(db, slug, true))).toEqual({
      visible: false,
      counted: false,
    });
    expect(await app(() => recordLinkAccess(db, "unknown-slug", true))).toEqual({
      visible: true,
      counted: false,
    });
  });

  it("keeps the page view table closed to the app role for writes", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    await expect(
      as(owner, (tx) =>
        tx.execute(
          sql`insert into studio_page_views (project_id, workspace_id, day, views)
              values (${target.projectId}::uuid, ${owner.workspaceId}::uuid, current_date, 99)`,
        ),
      ),
    ).rejects.toThrow();
  });
});

describe("migration 0039: bookmarks and project deletion", () => {
  it("bookmarks a version, renames it and removes it", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const set = await app(() =>
      setBookmark(db, owner, target.projectId, target.versionId, "Before the redesign"),
    );
    expect(set).toMatchObject({ versionId: target.versionId, name: "Before the redesign" });
    await app(() => setBookmark(db, owner, target.projectId, target.versionId, "Launch copy"));
    expect(
      (await app(() => listBookmarks(db, owner, target.projectId))).map((row) => row.name),
    ).toEqual(["Launch copy"]);
    const other = await seedProject(owner);
    expect(
      await app(() => setBookmark(db, owner, other.projectId, target.versionId, "Wrong")),
    ).toBeNull();
    expect(await app(() => removeBookmark(db, owner, target.projectId, target.versionId))).toBe(
      true,
    );
    expect(await app(() => listBookmarks(db, owner, target.projectId))).toEqual([]);
  });

  it("deletes a project with its settings and bookmarks, and refuses while a build runs", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    await app(() => saveProjectSettings(db, owner, target.projectId, { instructions: "Keep it" }));
    await app(() => setBookmark(db, owner, target.projectId, target.versionId, "Keep"));
    const runId = await newRun(owner, "studio");
    await as(owner, (tx) =>
      tx.execute(
        sql`update studio_projects set active_run_id = ${runId}::uuid where id = ${target.projectId}::uuid`,
      ),
    );
    expect(await app(() => deleteStudioProject(db, owner, target.projectId))).toBe("run_active");
    await as(owner, (tx) =>
      tx.execute(
        sql`update studio_projects set active_run_id = null where id = ${target.projectId}::uuid`,
      ),
    );
    const stranger = await guest();
    expect(await app(() => deleteStudioProject(db, stranger, target.projectId))).toBe("not_found");
    expect(await app(() => deleteStudioProject(db, owner, target.projectId))).toBe("deleted");
    expect(await count("studio_projects", "id", target.projectId)).toBe(0);
    expect(await count("studio_versions", "project_id", target.projectId)).toBe(0);
    expect(await count("studio_project_settings", "kit_project_id", target.projectId)).toBe(0);
    expect(await count("studio_version_bookmarks", "project_id", target.projectId)).toBe(0);
    expect(await app(() => getProjectSettings(db, owner, target.projectId))).toBeNull();
    const [audit] = await rowsOf(
      z.object({ n: z.coerce.number() }),
      db.execute(
        sql`select count(*) as n from audit_log
            where action = 'studio.project_deleted' and target = ${`studio-project:${target.projectId}`}`,
      ),
    );
    expect(audit?.n).toBe(1);
  });
});

describe("migration 0039: workspace profile and skills", () => {
  it("saves and reloads the workspace name and instructions", async () => {
    const owner = await guest();
    const before = await app(() => getWorkspaceProfile(db, owner));
    expect(before?.instructions).toBe("");
    await app(() =>
      saveWorkspaceProfile(db, owner, { name: "Acme studio", instructions: "Use plain words." }),
    );
    expect(await app(() => getWorkspaceProfile(db, owner))).toEqual({
      workspaceId: owner.workspaceId,
      name: "Acme studio",
      instructions: "Use plain words.",
    });
  });

  it("creates, lists, renames and deletes skills; names are unique per workspace", async () => {
    const owner = await guest();
    const skill = await app(() =>
      createSkill(db, owner, {
        name: "pricing-table",
        description: "How we lay out prices",
        triggers: ["pricing", "price list"],
        body: "Three tiers, monthly and yearly, the middle one highlighted.",
        source: "manual",
        sourceUrl: null,
      }),
    );
    expect(skill).toMatchObject({ name: "pricing-table", triggers: ["pricing", "price list"] });
    await expect(
      app(() =>
        createSkill(db, owner, {
          name: "pricing-table",
          description: "",
          triggers: [],
          body: "Again",
          source: "manual",
          sourceUrl: null,
        }),
      ),
    ).rejects.toBeInstanceOf(SkillConflictError);
    const imported = await app(() =>
      createSkill(db, owner, {
        name: "brand-voice",
        description: "",
        triggers: [],
        body: "Warm and short.",
        source: "url",
        sourceUrl: "https://example.com/voice.md",
      }),
    );
    expect(imported.sourceUrl).toBe("https://example.com/voice.md");
    const renamed = await app(() =>
      updateSkill(db, owner, skill.id, {
        name: "prices",
        description: "",
        triggers: ["plans"],
        body: "Two tiers.",
      }),
    );
    expect(renamed).toMatchObject({ name: "prices", triggers: ["plans"], body: "Two tiers." });
    expect((await app(() => listSkills(db, owner))).map((row) => row.name)).toEqual([
      "brand-voice",
      "prices",
    ]);
    const stranger = await guest();
    expect(await app(() => listSkills(db, stranger))).toEqual([]);
    expect(await app(() => deleteSkill(db, stranger, skill.id))).toBe(false);
    expect(await app(() => deleteSkill(db, owner, skill.id))).toBe(true);
    const exported = await app(() => exportWorkspaceStudio(db, owner));
    expect(exported.skills.map((row) => row.name)).toEqual(["brand-voice"]);
  });

  it("removes skills when the workspace settings row is erased", async () => {
    const owner = await guest();
    await app(() =>
      createSkill(db, owner, {
        name: "tone",
        description: "",
        triggers: [],
        body: "Friendly.",
        source: "manual",
        sourceUrl: null,
      }),
    );
    expect(await count("workspace_skills", "workspace_id", owner.workspaceId)).toBe(1);
    await db.execute(
      sql`delete from workspace_settings where workspace_id = ${owner.workspaceId}::uuid`,
    );
    expect(await count("workspace_skills", "workspace_id", owner.workspaceId)).toBe(0);
  });

  it("exports projects, versions and settings of the workspace only", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    await app(() => saveProjectSettings(db, owner, target.projectId, { category: "events" }));
    const exported = await app(() => exportWorkspaceStudio(db, owner));
    expect(exported.projects).toHaveLength(1);
    expect(exported.versions).toHaveLength(1);
    expect(exported.projectSettings).toHaveLength(1);
    const stranger = await guest();
    const empty = await app(() => exportWorkspaceStudio(db, stranger));
    expect(empty.projects).toEqual([]);
  });
});
