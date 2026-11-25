import {
  ARCHETYPES,
  GENERATION_MODES,
  PROJECT_STATUSES,
  PUBLICATION_STATUSES,
  REPORT_REASONS,
  STUDIO_LIMITS,
  STUDIO_RETENTION,
  VERSION_STATUSES,
  fillCounts,
  type ProjectSpec,
} from "@delegate/studio";
import { newAiKey, publicationSlug, specHash } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";
import { eq, sql, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { appendRunEvent, createGuestWorkspace, withTenant, type TenantTx } from "./client";
import {
  githubInstallations,
  runEvents,
  runs,
  STUDIO_ARCHETYPES,
  STUDIO_BLOB_MAX_BYTES,
  STUDIO_GENERATION_MODES,
  STUDIO_PROJECT_STATUSES,
  STUDIO_PUBLICATION_STATUSES,
  STUDIO_REPORT_REASONS,
  STUDIO_SPEC_MAX_TEXT_BYTES,
  STUDIO_VERSION_STATUSES,
  studioAiKeys,
  studioBlobs,
  studioProjects,
  studioPublications,
  studioReports,
  studioUsage,
  studioVersions,
  workspaces,
} from "./schema";
import {
  asAppLogin,
  asSessionRole,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

interface Tenant {
  userId: string;
  workspaceId: string;
}

const OUTPUT_HASH = "b".repeat(64);
const DAY_MS = 86_400_000;

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
let installation = 1000;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

const guest = (): Promise<Tenant> => asAppLogin(db, () => createGuestWorkspace(db));

const as = <T>(tenant: Tenant, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));

const anonymous = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local role delegate_app`);
      return fn(tx);
    }),
  );

async function connectGithub(tenant: Tenant, login = "octocat") {
  installation += 1;
  await db.insert(githubInstallations).values({
    workspaceId: tenant.workspaceId,
    installationId: installation,
    accountLogin: login,
    accountType: "User",
    repositorySelection: "selected",
    githubUserId: 583_231 + installation,
    githubLogin: login,
  });
}

async function newRun(tenant: Tenant, mission: string): Promise<string> {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: tenant.workspaceId, mission, input: {} })
      .returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

async function newProject(tenant: Tenant, name = "Paws of Leeds") {
  const [project] = await as(tenant, (tx) =>
    tx
      .insert(studioProjects)
      .values({ workspaceId: tenant.workspaceId, name, archetype: "landing" })
      .returning(),
  );
  if (project === undefined) throw new Error("project not created");
  return project;
}

interface VersionOptions {
  number?: number;
  parentVersionId?: string;
  spec?: ProjectSpec;
  status?: (typeof VERSION_STATUSES)[number];
}

function versionRow(
  tenant: Tenant,
  projectId: string,
  runId: string,
  options: VersionOptions = {},
) {
  const spec = options.spec ?? sampleSpec(projectId);
  return {
    projectId,
    workspaceId: tenant.workspaceId,
    number: options.number ?? 0,
    runId,
    label: "First version",
    spec,
    specHash: specHash(spec),
    outputHash: OUTPUT_HASH,
    kitVersion: spec.kitVersion,
    mode: "fallback",
    status: options.status ?? "checked",
    blocks: fillCounts(spec),
    ...(options.parentVersionId === undefined ? {} : { parentVersionId: options.parentVersionId }),
  };
}

async function newVersion(
  tenant: Tenant,
  projectId: string,
  runId: string,
  options: VersionOptions = {},
) {
  const [version] = await as(tenant, (tx) =>
    tx
      .insert(studioVersions)
      .values(versionRow(tenant, projectId, runId, options))
      .returning(),
  );
  if (version === undefined) throw new Error("version not created");
  return version;
}

async function seedProject(tenant: Tenant) {
  const project = await newProject(tenant);
  const runId = await newRun(tenant, "studio");
  const version = await newVersion(tenant, project.id, runId);
  return { project, runId, version };
}

interface ApprovalOptions {
  decidedBy?: { type: "guest" | "member" | "system"; id: string };
  approvedHash?: string;
  decision?: "approved" | "rejected";
}

async function approvedShipRun(
  tenant: Tenant,
  target: { projectId: string; versionId: string; specHash: string },
  options: ApprovalOptions = {},
): Promise<string> {
  const runId = await newRun(tenant, "studio-ship");
  await as(tenant, async (tx) => {
    await appendRunEvent(tx, {
      runId,
      workspaceId: tenant.workspaceId,
      type: "studio.ship.requested",
      payload: {
        approvalId: "ap_1",
        target: "share",
        projectId: target.projectId,
        versionId: target.versionId,
        specHash: target.specHash,
        outputHash: OUTPUT_HASH,
        title: "Share Paws of Leeds",
        reason: "Publishing a public page always needs human approval",
        files: 3,
        bytes: 4200,
        verdictArtifactId: "a1",
      },
    });
    await appendRunEvent(tx, {
      runId,
      workspaceId: tenant.workspaceId,
      type: "studio.ship.decided",
      payload: {
        approvalId: "ap_1",
        decision: options.decision ?? "approved",
        decidedBy: options.decidedBy ?? { type: "guest", id: tenant.userId },
        specHash: options.approvedHash ?? target.specHash,
      },
    });
  });
  return runId;
}

const publicationRow = z.object({
  id: z.uuid(),
  slug: z.string(),
  status: z.string(),
  github_login: z.string(),
  expires_at: z.coerce.date(),
});

function publishSql(
  target: { projectId: string; versionId: string; specHash: string },
  runId: string,
  slug: string,
  days = 30,
): SQL {
  const expires = new Date(Date.now() + days * DAY_MS).toISOString();
  return sql`select * from publish_studio_version(${target.projectId}, ${target.versionId}, ${runId}, ${target.specHash}, ${OUTPUT_HASH}, ${slug}, ${expires}::timestamptz)`;
}

async function published(tenant: Tenant) {
  await connectGithub(tenant);
  const { project, version } = await seedProject(tenant);
  const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
  const runId = await approvedShipRun(tenant, target);
  const slug = publicationSlug();
  const [publication] = await as(tenant, (tx) =>
    rowsOf(publicationRow, tx.execute(publishSql(target, runId, slug))),
  );
  if (publication === undefined) throw new Error("not published");
  return { project, version, target, slug, publication };
}

const resolved = (slug: string) =>
  anonymous((tx) =>
    rowsOf(
      z.object({ project_id: z.uuid(), github_login: z.string(), spec: z.unknown() }),
      tx.execute(sql`select * from resolve_studio_publication(${slug})`),
    ),
  );

const reported = (slug: string, reporter: string) =>
  anonymous((tx) =>
    rowsOf(
      z.object({ recorded: z.boolean(), suspended: z.boolean() }),
      tx.execute(
        sql`select * from report_studio_publication(${slug}, ${reporter.repeat(64)}, 'phishing', 'asks for a password')`,
      ),
    ),
  );

describe("studio tables mirror the contracts", () => {
  it("uses the same closed lists and size limits as @delegate/studio", () => {
    expect(STUDIO_ARCHETYPES).toEqual(ARCHETYPES);
    expect(STUDIO_PROJECT_STATUSES).toEqual(PROJECT_STATUSES);
    expect(STUDIO_GENERATION_MODES).toEqual(GENERATION_MODES);
    expect(STUDIO_VERSION_STATUSES).toEqual(VERSION_STATUSES);
    expect(STUDIO_PUBLICATION_STATUSES).toEqual(PUBLICATION_STATUSES);
    expect(STUDIO_REPORT_REASONS).toEqual(REPORT_REASONS);
    expect(STUDIO_SPEC_MAX_TEXT_BYTES).toBe(STUDIO_LIMITS.specBytes * 2);
    expect(STUDIO_BLOB_MAX_BYTES).toBe(STUDIO_LIMITS.datasetBytes);
  });

  it("forces row-level security on every studio table", async () => {
    const rows = await rowsOf(
      z.object({
        relname: z.string(),
        relrowsecurity: z.boolean(),
        relforcerowsecurity: z.boolean(),
      }),
      db.execute(
        sql`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname like 'studio\_%' and relkind = 'r' order by relname`,
      ),
    );
    expect(rows.map((row) => row.relname)).toEqual([
      "studio_ai_keys",
      "studio_blobs",
      "studio_projects",
      "studio_publications",
      "studio_reports",
      "studio_usage",
      "studio_versions",
    ]);
    for (const row of rows)
      expect(row, row.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe("studio projects", () => {
  it("belong to one workspace: another tenant sees nothing and cannot write into it", async () => {
    const mine = await guest();
    const other = await guest();
    const project = await newProject(mine);
    expect(await as(other, (tx) => tx.select().from(studioProjects))).toEqual([]);
    await expectDatabaseError(
      as(other, (tx) =>
        tx
          .insert(studioProjects)
          .values({ workspaceId: mine.workspaceId, name: "Intruder", archetype: "landing" }),
      ),
      /row-level security/,
    );
    const changed = await as(other, (tx) =>
      tx
        .update(studioProjects)
        .set({ name: "Hijacked" })
        .where(eq(studioProjects.id, project.id))
        .returning(),
    );
    expect(changed).toEqual([]);
  });

  it("expire with the demo workspace's retention, whatever the client sends", async () => {
    const tenant = await guest();
    const [project] = await as(tenant, (tx) =>
      tx
        .insert(studioProjects)
        .values({
          workspaceId: tenant.workspaceId,
          name: "Keeps forever?",
          archetype: "tracker",
          expiresAt: new Date(Date.now() + 400 * DAY_MS),
        })
        .returning(),
    );
    const days = ((project?.expiresAt?.getTime() ?? 0) - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(STUDIO_RETENTION.guest.projectDays - 0.01);
    expect(days).toBeLessThanOrEqual(STUDIO_RETENTION.guest.projectDays);
  });

  it("never expire in a workspace that is not a demo workspace", async () => {
    const tenant = await guest();
    await db
      .update(workspaces)
      .set({ isDemo: false, retentionDays: 365 })
      .where(eq(workspaces.id, tenant.workspaceId));
    expect((await newProject(tenant)).expiresAt).toBeNull();
  });

  it("are capped at three for an anonymous guest and ten once GitHub is connected", async () => {
    const tenant = await guest();
    for (let index = 0; index < STUDIO_RETENTION.guest.projects; index += 1)
      await newProject(tenant, `Project ${String(index)}`);
    await expectDatabaseError(
      newProject(tenant, "One too many"),
      /studio project limit reached: 3 of 3/,
    );
    await connectGithub(tenant);
    await newProject(tenant, "Allowed after connecting");
  });

  it("do not let the app move the head or the expiry directly", async () => {
    const tenant = await guest();
    const project = await newProject(tenant);
    for (const patch of [
      { headVersionId: project.id },
      { expiresAt: new Date(Date.now() + 400 * DAY_MS) },
    ])
      await expectDatabaseError(
        as(tenant, (tx) =>
          tx.update(studioProjects).set(patch).where(eq(studioProjects.id, project.id)),
        ),
        /permission denied for table studio_projects/,
      );
    await expectDatabaseError(
      as(tenant, (tx) => tx.delete(studioProjects).where(eq(studioProjects.id, project.id))),
      /permission denied for table studio_projects/,
    );
  });

  it("let one run at a time claim a project with a conditional update", async () => {
    const tenant = await guest();
    const project = await newProject(tenant);
    const claim = (runId: string) =>
      as(tenant, (tx) =>
        tx
          .update(studioProjects)
          .set({ activeRunId: runId })
          .where(
            sql`${studioProjects.id} = ${project.id} and (${studioProjects.activeRunId} is null or ${studioProjects.activeRunId} = ${runId})`,
          )
          .returning({ id: studioProjects.id }),
      );
    const first = await newRun(tenant, "studio");
    const second = await newRun(tenant, "studio");
    expect(await claim(first)).toHaveLength(1);
    expect(await claim(second)).toHaveLength(0);
    expect(await claim(first)).toHaveLength(1);
  });
});

describe("studio versions", () => {
  it("are numbered in order, move the project head and rename the project from the spec", async () => {
    const tenant = await guest();
    const { project, runId, version } = await seedProject(tenant);
    expect(version.number).toBe(0);
    const renamed = { ...sampleSpec(project.id), name: "Walks your dog will love" };
    await expectDatabaseError(
      newVersion(tenant, project.id, runId, { number: 2, spec: renamed }),
      /is at version 0, not 1/,
    );
    const next = await newVersion(tenant, project.id, runId, {
      number: 1,
      parentVersionId: version.id,
      spec: renamed,
    });
    const [after] = await as(tenant, (tx) =>
      tx.select().from(studioProjects).where(eq(studioProjects.id, project.id)),
    );
    expect(after).toMatchObject({ headVersionId: next.id, name: "Walks your dog will love" });
  });

  it("must come from a studio run of the same workspace", async () => {
    const tenant = await guest();
    const project = await newProject(tenant);
    const research = await newRun(tenant, "company-xray");
    await expectDatabaseError(
      newVersion(tenant, project.id, research),
      /must come from a studio run/,
    );
    const other = await guest();
    const foreignRun = await newRun(other, "studio");
    await expectDatabaseError(newVersion(tenant, project.id, foreignRun), /studio run|foreign key/);
  });

  it("are immutable: the app can neither update nor delete one", async () => {
    const tenant = await guest();
    const { version } = await seedProject(tenant);
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx
          .update(studioVersions)
          .set({ label: "Rewritten" })
          .where(eq(studioVersions.id, version.id)),
      ),
      /permission denied for table studio_versions/,
    );
    await expectDatabaseError(
      as(tenant, (tx) => tx.delete(studioVersions).where(eq(studioVersions.id, version.id))),
      /permission denied for table studio_versions/,
    );
  });

  it("reject a spec of another project, a parent of another project and an oversized spec", async () => {
    const tenant = await guest();
    const first = await seedProject(tenant);
    const second = await seedProject(tenant);
    await expectDatabaseError(
      newVersion(tenant, first.project.id, first.runId, {
        number: 1,
        spec: sampleSpec(second.project.id),
      }),
      /studio_versions_spec_belongs_to_project/,
    );
    await expectDatabaseError(
      newVersion(tenant, first.project.id, first.runId, {
        number: 1,
        parentVersionId: second.version.id,
      }),
      /parent version belongs to another project/,
    );
    const huge = {
      ...sampleSpec(first.project.id),
      unsupported: Array.from({ length: 12 }, () => ({
        feature: "payments" as const,
        text: "x".repeat(160),
        alternative: "y".repeat(200),
      })),
      name: "Bloated",
    };
    const padded = {
      ...huge,
      padding: "z".repeat(STUDIO_SPEC_MAX_TEXT_BYTES),
    } as unknown as ProjectSpec;
    await expectDatabaseError(
      newVersion(tenant, first.project.id, first.runId, { number: 1, spec: padded }),
      /studio_versions_spec_is_bounded_object/,
    );
  });

  it("are capped at twenty per project for an anonymous guest", async () => {
    const tenant = await guest();
    const { project, runId } = await seedProject(tenant);
    for (let number = 1; number < STUDIO_RETENTION.guest.versionsPerProject; number += 1)
      await newVersion(tenant, project.id, runId, { number });
    await expectDatabaseError(
      newVersion(tenant, project.id, runId, {
        number: STUDIO_RETENTION.guest.versionsPerProject,
      }),
      /studio version limit reached: 20 per project/,
    );
  });

  it("are invisible to other tenants, and their projects closed to them", async () => {
    const mine = await guest();
    const other = await guest();
    const { project } = await seedProject(mine);
    expect(await as(other, (tx) => tx.select().from(studioVersions))).toEqual([]);
    const otherRun = await newRun(other, "studio");
    await expectDatabaseError(
      as(other, (tx) =>
        tx.insert(studioVersions).values({
          ...versionRow(other, project.id, otherRun, { number: 1 }),
          workspaceId: other.workspaceId,
        }),
      ),
      /not open for new versions|foreign key/,
    );
  });

  it("store datasets as size-checked blobs", async () => {
    const tenant = await guest();
    const { project } = await seedProject(tenant);
    const bytes = new TextEncoder().encode("day,walks\nMon,4\n");
    const row = {
      projectId: project.id,
      workspaceId: tenant.workspaceId,
      sha256: "c".repeat(64),
      mediaType: "text/csv",
      bytes,
      size: bytes.byteLength,
    };
    await as(tenant, (tx) => tx.insert(studioBlobs).values(row));
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx.insert(studioBlobs).values({ ...row, sha256: "d".repeat(64), size: row.size + 1 }),
      ),
      /studio_blobs_size_bounded/,
    );
    const [stored] = await as(tenant, (tx) =>
      tx.select({ size: studioBlobs.size }).from(studioBlobs),
    );
    expect(stored?.size).toBe(bytes.byteLength);
  });
});

describe("publishing a share link", () => {
  it("is refused for an anonymous guest, even with an approval in the log", async () => {
    const tenant = await guest();
    const { project, version } = await seedProject(tenant);
    const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
    const runId = await approvedShipRun(tenant, target);
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, runId, publicationSlug()))),
      /publishing needs a connected GitHub account/,
    );
  });

  it("is refused without a human approval of the exact bytes in a studio-ship run", async () => {
    const tenant = await guest();
    await connectGithub(tenant);
    const { project, version, runId: buildRun } = await seedProject(tenant);
    const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
    const attempts = [
      buildRun,
      await newRun(tenant, "studio-ship"),
      await approvedShipRun(tenant, target, { decision: "rejected" }),
      await approvedShipRun(tenant, target, { decidedBy: { type: "system", id: "auto-approve" } }),
      await approvedShipRun(tenant, target, { approvedHash: "e".repeat(64) }),
    ];
    for (const runId of attempts)
      await expectDatabaseError(
        as(tenant, (tx) => tx.execute(publishSql(target, runId, publicationSlug()))),
        /publishing needs a human approval of these exact bytes/,
      );
    const swapped = { ...target, specHash: "e".repeat(64) };
    const approved = await approvedShipRun(tenant, target);
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(swapped, approved, publicationSlug()))),
      /does not match the approved hashes/,
    );
  });

  it("publishes once per approval, under the connected GitHub login, never beyond the project's life", async () => {
    const tenant = await guest();
    const { target, slug, publication } = await published(tenant);
    expect(publication).toMatchObject({ slug, status: "live", github_login: "octocat" });
    const days = (publication.expires_at.getTime() - Date.now()) / DAY_MS;
    expect(days).toBeLessThanOrEqual(STUDIO_RETENTION.guest.projectDays);
    expect(days).toBeGreaterThan(STUDIO_RETENTION.guest.projectDays - 0.01);

    const [row] = await db
      .select()
      .from(studioPublications)
      .where(eq(studioPublications.slug, slug));
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, row?.runId ?? "", publicationSlug()))),
      /this approval was already used/,
    );
  });

  it("cannot be written or re-opened by the app outside the functions", async () => {
    const tenant = await guest();
    const { project, version, slug } = await published(tenant);
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx.insert(studioPublications).values({
          projectId: project.id,
          workspaceId: tenant.workspaceId,
          versionId: version.id,
          slug: publicationSlug(),
          specHash: version.specHash,
          outputHash: OUTPUT_HASH,
          runId: version.runId,
          githubUserId: 1,
          githubLogin: "octocat",
          expiresAt: new Date(Date.now() + DAY_MS),
        }),
      ),
      /permission denied for table studio_publications/,
    );
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx
          .update(studioPublications)
          .set({ status: "live" })
          .where(eq(studioPublications.slug, slug)),
      ),
      /permission denied for table studio_publications/,
    );
  });

  it("serves a live link to anyone by slug, and nothing for an unknown slug", async () => {
    const tenant = await guest();
    const { project, slug } = await published(tenant);
    const [hit] = await resolved(slug);
    expect(hit).toMatchObject({ project_id: project.id, github_login: "octocat" });
    expect((hit?.spec as ProjectSpec).projectId).toBe(project.id);
    expect(await resolved(publicationSlug())).toEqual([]);
  });

  it("allows at most three live links per workspace", async () => {
    const tenant = await guest();
    const { project, version, target } = await published(tenant);
    for (let index = 0; index < 2; index += 1) {
      const runId = await approvedShipRun(tenant, target);
      await as(tenant, (tx) => tx.execute(publishSql(target, runId, publicationSlug())));
    }
    const runId = await approvedShipRun(tenant, target);
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, runId, publicationSlug()))),
      /studio publication limit reached/,
    );
    expect(project.id).toBe(version.projectId);
  });

  it("is suspended by three distinct reporters and stays down", async () => {
    const tenant = await guest();
    const { slug } = await published(tenant);
    expect(await reported(slug, "1")).toEqual([{ recorded: true, suspended: false }]);
    expect(await reported(slug, "1")).toEqual([{ recorded: false, suspended: false }]);
    expect(await reported(slug, "2")).toEqual([{ recorded: true, suspended: false }]);
    expect(await reported(slug, "3")).toEqual([{ recorded: true, suspended: true }]);
    expect(await resolved(slug)).toEqual([]);
    const [row] = await as(tenant, (tx) =>
      tx.select().from(studioPublications).where(eq(studioPublications.slug, slug)),
    );
    expect(row).toMatchObject({ status: "suspended", reports: 3 });
    const reasons = await as(tenant, (tx) =>
      tx.select({ reason: studioReports.reason }).from(studioReports),
    );
    expect(reasons).toHaveLength(3);
    await expectDatabaseError(
      as(tenant, (tx) => tx.select({ note: studioReports.note }).from(studioReports)),
      /permission denied for table studio_reports/,
    );
  });

  it("can be revoked by its workspace and by nobody else", async () => {
    const tenant = await guest();
    const other = await guest();
    const { publication, slug } = await published(tenant);
    const revoke = (who: Tenant) =>
      as(who, (tx) =>
        rowsOf(
          z.object({ revoked: z.boolean() }),
          tx.execute(sql`select revoke_studio_publication(${publication.id}) as revoked`),
        ),
      );
    expect(await revoke(other)).toEqual([{ revoked: false }]);
    expect(await resolved(slug)).toHaveLength(1);
    expect(await revoke(tenant)).toEqual([{ revoked: true }]);
    expect(await resolved(slug)).toEqual([]);
    expect(await revoke(tenant)).toEqual([{ revoked: false }]);
  });

  it("can be taken down by the maintenance role only", async () => {
    const tenant = await guest();
    const { slug } = await published(tenant);
    const takedown = sql`select takedown_studio_publication(${slug}, 'Phishing report confirmed') as done`;
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(takedown)),
      /permission denied for function takedown_studio_publication/,
    );
    await db.execute(sql`create role studio_cron_login login noinherit`);
    await db.execute(sql`grant delegate_maintenance to studio_cron_login`);
    const done = await asSessionRole(db, "studio_cron_login", () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role delegate_maintenance`);
        return rowsOf(z.object({ done: z.boolean() }), tx.execute(takedown));
      }),
    );
    expect(done).toEqual([{ done: true }]);
    expect(await resolved(slug)).toEqual([]);
  });
});

describe("publishable AI keys", () => {
  const resolveKey = (prefix: string, keyHash: string) =>
    anonymous((tx) =>
      rowsOf(
        z.object({ project_id: z.uuid(), origins: z.array(z.string()), is_demo: z.boolean() }),
        tx.execute(sql`select * from resolve_studio_ai_key(${prefix}, ${keyHash})`),
      ),
    );

  it("are stored as a prefix and a hash the app cannot read back", async () => {
    const tenant = await guest();
    const { project } = await seedProject(tenant);
    const key = newAiKey();
    await as(tenant, (tx) =>
      tx.insert(studioAiKeys).values({
        projectId: project.id,
        workspaceId: tenant.workspaceId,
        prefix: key.prefix,
        keyHash: key.keyHash,
        origins: ["https://paws.example"],
      }),
    );
    await expectDatabaseError(
      as(tenant, (tx) => tx.select({ keyHash: studioAiKeys.keyHash }).from(studioAiKeys)),
      /permission denied for table studio_ai_keys/,
    );
    expect(await resolveKey(key.prefix, key.keyHash)).toEqual([
      { project_id: project.id, origins: ["https://paws.example"], is_demo: true },
    ]);
    expect(await resolveKey(key.prefix, "f".repeat(64))).toEqual([]);
  });

  it("stop resolving once revoked, and cannot be restored", async () => {
    const tenant = await guest();
    const { project } = await seedProject(tenant);
    const key = newAiKey();
    await as(tenant, (tx) =>
      tx.insert(studioAiKeys).values({
        projectId: project.id,
        workspaceId: tenant.workspaceId,
        prefix: key.prefix,
        keyHash: key.keyHash,
        origins: ["https://paws.example"],
      }),
    );
    const setRevoked = (revokedAt: Date | null) =>
      as(tenant, (tx) =>
        tx.update(studioAiKeys).set({ revokedAt }).where(eq(studioAiKeys.prefix, key.prefix)),
      );
    await setRevoked(new Date());
    expect(await resolveKey(key.prefix, key.keyHash)).toEqual([]);
    await expectDatabaseError(setRevoked(null), /is revoked and cannot be restored/);
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx
          .update(studioAiKeys)
          .set({ origins: ["https://evil.example"] })
          .where(eq(studioAiKeys.prefix, key.prefix)),
      ),
      /permission denied for table studio_ai_keys/,
    );
  });
});

describe("durable quotas", () => {
  const take = (subject: string, limit: number, cost = 1, scope = "ai.project.day") =>
    anonymous((tx) =>
      rowsOf(
        z.object({ allowed: z.boolean(), used: z.number(), resets_at: z.coerce.date() }),
        tx.execute(
          sql`select * from take_studio_quota(${scope}, ${subject}, 86400, ${limit}, ${cost})`,
        ),
      ),
    );

  it("count per scope and subject in Postgres, so every function instance shares them", async () => {
    expect(await take("project-a", 2)).toMatchObject([{ allowed: true, used: 1 }]);
    expect(await take("project-a", 2)).toMatchObject([{ allowed: true, used: 2 }]);
    const [refused] = await take("project-a", 2);
    expect(refused).toMatchObject({ allowed: false, used: 2 });
    expect(refused?.resets_at.getTime()).toBeGreaterThan(Date.now());
    expect(await take("project-b", 2)).toMatchObject([{ allowed: true, used: 1 }]);
    expect(await take("project-a", 2, 1, "ai.global.day")).toMatchObject([
      { allowed: true, used: 1 },
    ]);
  });

  it("refuse a cost above the limit without consuming anything", async () => {
    expect(await take("project-c", 2, 3)).toMatchObject([{ allowed: false, used: 0 }]);
    expect(await take("project-c", 2, 2)).toMatchObject([{ allowed: true, used: 2 }]);
  });

  it("reject invalid arguments and direct access to the counters", async () => {
    await expectDatabaseError(take("project-d", 0), /invalid studio quota arguments/);
    await expectDatabaseError(take("project-d", 5, 1, "Not A Scope"), /studio_usage_scope_format/);
    await expectDatabaseError(
      anonymous((tx) => tx.select().from(studioUsage)),
      /permission denied for table studio_usage/,
    );
  });
});

describe("retention sweep", () => {
  const sweep = (tenant: Tenant) =>
    as(tenant, (tx) =>
      rowsOf(
        z.object({
          purged_runs: z.number(),
          expired_projects: z.number(),
          expired_publications: z.number(),
        }),
        tx.execute(sql`select * from run_retention_sweep()`),
      ),
    );

  it("can be run by the app: it purges expired demo runs, projects and links", async () => {
    const tenant = await guest();
    const { project, slug } = await published(tenant);
    const keeper = await seedProject(tenant);
    const [oldRun] = await db
      .insert(runs)
      .values({
        workspaceId: tenant.workspaceId,
        mission: "company-xray",
        input: {},
        createdAt: new Date(Date.now() - 9 * DAY_MS),
      })
      .returning();
    await db.insert(runEvents).values({
      runId: oldRun?.id ?? "",
      workspaceId: tenant.workspaceId,
      seq: 1,
      type: "run.created",
    });
    await db
      .update(studioProjects)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(studioProjects.id, project.id));

    expect(await resolved(slug)).toEqual([]);
    const [result] = await sweep(tenant);
    expect(result?.purged_runs).toBeGreaterThanOrEqual(1);
    expect(result?.expired_projects).toBe(1);

    expect(
      await db
        .select()
        .from(runs)
        .where(eq(runs.id, oldRun?.id ?? "")),
    ).toEqual([]);
    expect(await db.select().from(studioProjects).where(eq(studioProjects.id, project.id))).toEqual(
      [],
    );
    expect(
      await db.select().from(studioVersions).where(eq(studioVersions.projectId, project.id)),
    ).toEqual([]);
    expect(
      await db.select().from(studioPublications).where(eq(studioPublications.slug, slug)),
    ).toEqual([]);
    expect(
      await db.select().from(studioVersions).where(eq(studioVersions.projectId, keeper.project.id)),
    ).toHaveLength(1);
  });

  it("removes a guest's versions when their run passes the demo retention", async () => {
    const tenant = await guest();
    const project = await newProject(tenant);
    const [oldRun] = await db
      .insert(runs)
      .values({
        workspaceId: tenant.workspaceId,
        mission: "studio",
        input: {},
        createdAt: new Date(Date.now() - 9 * DAY_MS),
      })
      .returning();
    await newVersion(tenant, project.id, oldRun?.id ?? "");
    await sweep(tenant);
    expect(
      await db.select().from(studioVersions).where(eq(studioVersions.projectId, project.id)),
    ).toEqual([]);
  });

  it("reports the storage Studio uses", async () => {
    const tenant = await guest();
    await seedProject(tenant);
    const [usage] = await as(tenant, (tx) =>
      rowsOf(
        z.object({ bytes: z.coerce.number() }),
        tx.execute(sql`select studio_storage_bytes() as bytes`),
      ),
    );
    expect(usage?.bytes).toBeGreaterThan(200);
  });
});
