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
  approvals,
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
  studioDeniedIdentities,
  studioProjects,
  studioPublications,
  studioReports,
  studioTotals,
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
const KIT_VERSION = "0.0.1";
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

async function connectGithub(tenant: Tenant, login = "octocat", githubUserId?: number) {
  installation += 1;
  await db.insert(githubInstallations).values({
    workspaceId: tenant.workspaceId,
    installationId: installation,
    accountLogin: login,
    accountType: "User",
    repositorySelection: "selected",
    githubUserId: githubUserId ?? 583_231 + installation,
    githubLogin: login,
  });
}

async function newRun(tenant: Tenant, mission: string, parentRunId?: string): Promise<string> {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({
        workspaceId: tenant.workspaceId,
        mission,
        input: {},
        ...(parentRunId === undefined ? {} : { parentRunId }),
      })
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
  approval?: boolean;
  outputHash?: string;
  kitVersion?: string;
  parentRunId?: string;
}

async function approvedShipRun(
  tenant: Tenant,
  target: { projectId: string; versionId: string; specHash: string },
  options: ApprovalOptions = {},
): Promise<string> {
  const runId = await newRun(tenant, "studio-ship", options.parentRunId);
  const outputHash = options.outputHash ?? OUTPUT_HASH;
  if (options.approval !== false)
    await as(tenant, async (tx) => {
      const [approval] = await tx
        .insert(approvals)
        .values({
          runId,
          workspaceId: tenant.workspaceId,
          stepId: "approve",
          action: { kind: "studio-ship", specHash: target.specHash, outputHash },
        })
        .returning({ id: approvals.id });
      await tx.execute(
        sql`select resolve_approval(${approval?.id ?? ""}, ${options.decision ?? "approved"})`,
      );
    });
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
        outputHash,
        kitVersion: options.kitVersion ?? KIT_VERSION,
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
  rendering: { outputHash?: string; kitVersion?: string } = {},
): SQL {
  const expires = new Date(Date.now() + days * DAY_MS).toISOString();
  return sql`select * from publish_studio_version(${target.projectId}, ${target.versionId}, ${runId}, ${target.specHash}, ${rendering.outputHash ?? OUTPUT_HASH}, ${rendering.kitVersion ?? KIT_VERSION}, ${slug}, ${expires}::timestamptz)`;
}

async function published(tenant: Tenant, githubUserId?: number) {
  await connectGithub(tenant, "octocat", githubUserId);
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
    expect(STUDIO_SPEC_MAX_TEXT_BYTES).toBe(STUDIO_LIMITS.specBytes);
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
      "studio_analytics_salts",
      "studio_app_buckets",
      "studio_app_errors",
      "studio_app_files",
      "studio_app_invites",
      "studio_app_password_resets",
      "studio_app_sessions",
      "studio_app_traffic",
      "studio_app_users",
      "studio_app_visitors",
      "studio_attachments",
      "studio_blobs",
      "studio_code_builds",
      "studio_code_projects",
      "studio_code_versions",
      "studio_data_keys",
      "studio_data_rows",
      "studio_data_tables",
      "studio_denied_identities",
      "studio_deploy_targets",
      "studio_deploys",
      "studio_embed_snapshots",
      "studio_embeds",
      "studio_page_views",
      "studio_previews",
      "studio_project_domains",
      "studio_project_integrations",
      "studio_project_secrets",
      "studio_project_services",
      "studio_project_settings",
      "studio_projects",
      "studio_public_links",
      "studio_public_reports",
      "studio_publications",
      "studio_reports",
      "studio_sandbox_cpu",
      "studio_totals",
      "studio_usage",
      "studio_version_bookmarks",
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
    const padded = (bytes: number) =>
      ({ ...huge, padding: "z".repeat(bytes) }) as unknown as ProjectSpec;
    await expectDatabaseError(
      newVersion(tenant, first.project.id, first.runId, {
        number: 1,
        spec: padded(STUDIO_LIMITS.guestSpecBytes),
      }),
      /studio spec is too large for a guest project/,
    );
    await connectGithub(tenant);
    await expectDatabaseError(
      newVersion(tenant, first.project.id, first.runId, {
        number: 1,
        spec: padded(STUDIO_SPEC_MAX_TEXT_BYTES),
      }),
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
      await approvedShipRun(tenant, target, { approval: false }),
      await approvedShipRun(tenant, target, { kitVersion: "0.0.2" }),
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
    expect(days).toBeLessThanOrEqual(STUDIO_RETENTION.publication.maxDays);
    expect(days).toBeGreaterThan(STUDIO_RETENTION.publication.maxDays - 0.01);

    const [row] = await db
      .select()
      .from(studioPublications)
      .where(eq(studioPublications.slug, slug));
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, row?.runId ?? "", publicationSlug()))),
      /this approval was already used/,
    );
  });

  it("never outlives a project that expires sooner than the link would", async () => {
    const tenant = await guest();
    await db
      .update(workspaces)
      .set({ retentionDays: 2 })
      .where(eq(workspaces.id, tenant.workspaceId));
    const { publication } = await published(tenant);
    const days = (publication.expires_at.getTime() - Date.now()) / DAY_MS;
    expect(days).toBeLessThanOrEqual(2);
    expect(days).toBeGreaterThan(1.99);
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
          kitVersion: KIT_VERSION,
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
        createdAt: new Date(Date.now() - 91 * DAY_MS),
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
        createdAt: new Date(Date.now() - 91 * DAY_MS),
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

describe("workspace erasure", () => {
  it("deletes a workspace's projects, versions, datasets, keys, links and reports, and nothing of another", async () => {
    const tenant = await guest();
    const other = await guest();
    const { project, slug } = await published(tenant);
    const bytes = new TextEncoder().encode("day,walks\nMon,4\n");
    await as(tenant, (tx) =>
      tx.insert(studioBlobs).values({
        projectId: project.id,
        workspaceId: tenant.workspaceId,
        sha256: "e".repeat(64),
        mediaType: "text/csv",
        bytes,
        size: bytes.byteLength,
      }),
    );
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
    expect(await reported(slug, "9")).toEqual([{ recorded: true, suspended: false }]);
    const kept = await seedProject(other);

    const tables = [
      studioProjects,
      studioVersions,
      studioBlobs,
      studioAiKeys,
      studioPublications,
      studioReports,
    ] as const;
    const rowsIn = async (workspaceId: string) => {
      const counts: number[] = [];
      for (const table of tables)
        counts.push(
          (await db.select().from(table).where(eq(table.workspaceId, workspaceId))).length,
        );
      return counts;
    };
    expect(await rowsIn(tenant.workspaceId)).toEqual([1, 1, 1, 1, 1, 1]);
    const otherBefore = await rowsIn(other.workspaceId);
    const [stored] = await rowsOf(
      z.object({ bytes: z.coerce.number() }),
      db.execute(
        sql`select (select coalesce(sum(octet_length(v.spec::text)), 0) from studio_versions v where v.workspace_id = ${tenant.workspaceId})
          + (select coalesce(sum(b.size), 0) from studio_blobs b where b.workspace_id = ${tenant.workspaceId}) as bytes`,
      ),
    );
    const totalBefore = (await db.select().from(studioTotals))[0]?.bytes ?? 0;

    const [erased] = await as(tenant, (tx) =>
      rowsOf(
        z.object({ result: z.object({ counts: z.record(z.string(), z.number()) }) }),
        tx.execute(sql`select delete_workspace_data(${tenant.workspaceId}::uuid) as result`),
      ),
    );
    expect(erased?.result.counts).toMatchObject({
      studioProjects: 1,
      studioVersions: 1,
      studioBlobs: 1,
      studioAiKeys: 1,
      studioPublications: 1,
      studioReports: 1,
    });

    expect(await rowsIn(tenant.workspaceId)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await rowsIn(other.workspaceId)).toEqual(otherBefore);
    expect(await resolved(slug)).toEqual([]);
    expect(
      await db.select().from(studioProjects).where(eq(studioProjects.id, kept.project.id)),
    ).toHaveLength(1);
    expect((await db.select().from(studioTotals))[0]?.bytes ?? 0).toBe(
      totalBefore - (stored?.bytes ?? 0),
    );
  });
});

describe("studio abuse cases against the SQL rules", () => {
  const asOperator = <T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> => db.transaction(fn);
  const takedown = (slug: string, denyAuthor = true) =>
    asOperator((tx) =>
      tx.execute(sql`select takedown_studio_publication(${slug}, 'Phishing', ${denyAuthor})`),
    );
  const statusOf = async (slug: string) =>
    (await db.select().from(studioPublications).where(eq(studioPublications.slug, slug)))[0]
      ?.status;
  const attempt = async (tenant: Tenant, target: Parameters<typeof publishSql>[0]) => {
    const runId = await approvedShipRun(tenant, target);
    return as(tenant, (tx) => tx.execute(publishSql(target, runId, publicationSlug())));
  };

  it("republish after a takedown: the same GitHub user is refused in every workspace", async () => {
    const githubUserId = 9_100_001;
    const author = await guest();
    const first = await published(author, githubUserId);
    const secondRun = await approvedShipRun(author, first.target);
    const secondSlug = publicationSlug();
    await as(author, (tx) => tx.execute(publishSql(first.target, secondRun, secondSlug)));

    await takedown(first.slug);
    expect(await statusOf(first.slug)).toBe("suspended");
    expect(await statusOf(secondSlug)).toBe("suspended");
    expect(
      await db
        .select()
        .from(studioDeniedIdentities)
        .where(eq(studioDeniedIdentities.githubUserId, githubUserId)),
    ).toMatchObject([{ githubUserId, githubLogin: "octocat", reason: "Phishing" }]);
    await expectDatabaseError(attempt(author, first.target), /this GitHub account may not publish/);

    const sock = await guest();
    await connectGithub(sock, "octocat", githubUserId);
    const fresh = await seedProject(sock);
    await expectDatabaseError(
      attempt(sock, {
        projectId: fresh.project.id,
        versionId: fresh.version.id,
        specHash: fresh.version.specHash,
      }),
      /this GitHub account may not publish/,
    );
    await expectDatabaseError(
      as(author, (tx) => tx.select().from(studioDeniedIdentities)),
      /permission denied for table studio_denied_identities/,
    );
  });

  it("republish after reports: a project with a suspended page cannot publish again until the operator restores it", async () => {
    const tenant = await guest();
    const { slug, target } = await published(tenant);
    for (const reporter of ["1", "2", "3"]) await reported(slug, reporter);
    await expectDatabaseError(attempt(tenant, target), /a page of this project was taken down/);

    const restore = sql`select restore_studio_publication(${slug}) as done`;
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(restore)),
      /permission denied for function restore_studio_publication/,
    );
    expect(
      await asOperator((tx) => rowsOf(z.object({ done: z.boolean() }), tx.execute(restore))),
    ).toEqual([{ done: true }]);
    expect(await resolved(slug)).toHaveLength(1);
    const [row] = await db
      .select()
      .from(studioPublications)
      .where(eq(studioPublications.slug, slug));
    expect(row).toMatchObject({ status: "live", reports: 0, suspendedReason: null });
    expect(await reported(slug, "4")).toEqual([{ recorded: true, suspended: false }]);
  });

  it("one GitHub user in several guest workspaces holds three live links in total", async () => {
    const githubUserId = 9_100_002;
    const first = await guest();
    const one = await published(first, githubUserId);
    await attempt(first, one.target);
    const second = await guest();
    await published(second, githubUserId);
    const third = await guest();
    await connectGithub(third, "octocat", githubUserId);
    const project = await seedProject(third);
    await expectDatabaseError(
      attempt(third, {
        projectId: project.project.id,
        versionId: project.version.id,
        specHash: project.version.specHash,
      }),
      /3 live links per GitHub account/,
    );
  });

  it("publishes at most six links a day, however many are revoked in between", async () => {
    const tenant = await guest();
    const { target, publication } = await published(tenant);
    const revoke = (id: string) =>
      as(tenant, (tx) => tx.execute(sql`select revoke_studio_publication(${id})`));
    await revoke(publication.id);
    for (let index = 0; index < 5; index += 1) {
      const runId = await approvedShipRun(tenant, target);
      const [row] = await as(tenant, (tx) =>
        rowsOf(publicationRow, tx.execute(publishSql(target, runId, publicationSlug()))),
      );
      await revoke(row?.id ?? "");
    }
    await expectDatabaseError(attempt(tenant, target), /6 links a day/);
  });

  it("a forked or child ship run cannot publish on the approval it copied", async () => {
    const tenant = await guest();
    await connectGithub(tenant);
    const { project, version } = await seedProject(tenant);
    const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
    const parent = await approvedShipRun(tenant, target);
    const fork = await approvedShipRun(tenant, target, { parentRunId: parent });
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, fork, publicationSlug()))),
      /publishing needs a human approval of these exact bytes/,
    );
    await as(tenant, (tx) => tx.execute(publishSql(target, parent, publicationSlug())));
  });

  it("binds an approval to the bytes of one kit: another rendering needs its own request", async () => {
    const tenant = await guest();
    await connectGithub(tenant);
    const { project, version } = await seedProject(tenant);
    const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
    const other = "c".repeat(64);
    const sameKit = await approvedShipRun(tenant, target, { outputHash: other });
    await expectDatabaseError(
      as(tenant, (tx) =>
        tx.execute(publishSql(target, sameKit, publicationSlug(), 30, { outputHash: other })),
      ),
      /does not match the approved hashes/,
    );
    const newKit = await approvedShipRun(tenant, target, {
      outputHash: other,
      kitVersion: "0.0.2",
    });
    await expectDatabaseError(
      as(tenant, (tx) => tx.execute(publishSql(target, newKit, publicationSlug()))),
      /publishing needs a human approval of these exact bytes/,
    );
    const rendering = { outputHash: other, kitVersion: "0.0.2" };
    const [row] = await as(tenant, (tx) =>
      rowsOf(
        publicationRow.extend({ kit_version: z.string(), output_hash: z.string() }),
        tx.execute(publishSql(target, newKit, publicationSlug(), 30, rendering)),
      ),
    );
    expect(row).toMatchObject({ kit_version: "0.0.2", output_hash: other });
  });

  it("stores at most fifty reports for one link", async () => {
    const tenant = await guest();
    const { slug, publication } = await published(tenant);
    for (let index = 0; index < 52; index += 1)
      await anonymous((tx) =>
        tx.execute(
          sql`select * from report_studio_publication(${slug}, ${index.toString(16).padStart(64, "0")}, 'scam', null)`,
        ),
      );
    const stored = await db
      .select()
      .from(studioReports)
      .where(eq(studioReports.publicationId, publication.id));
    expect(stored).toHaveLength(STUDIO_RETENTION.publication.reportsStored);
  });

  it("storage filling: Postgres refuses guest versions near the budget and everyone at it", async () => {
    const anonymousGuest = await guest();
    const connected = await guest();
    await connectGithub(connected);
    const mine = await seedProject(anonymousGuest);
    const theirs = await seedProject(connected);
    const setBytes = (bytes: number) => db.update(studioTotals).set({ bytes });
    const [before] = await db.select().from(studioTotals);
    const next = (seed: Awaited<ReturnType<typeof seedProject>>, name: string) => ({
      number: 1,
      parentVersionId: seed.version.id,
      spec: { ...sampleSpec(seed.project.id), name },
    });
    try {
      await setBytes(STUDIO_RETENTION.storageBudgetBytes * STUDIO_RETENTION.storageRefuseGuestsAt);
      await expectDatabaseError(
        newVersion(anonymousGuest, mine.project.id, mine.runId, next(mine, "Guest change")),
        /studio storage is full/,
      );
      await expectDatabaseError(
        as(anonymousGuest, (tx) =>
          tx.insert(studioBlobs).values({
            projectId: mine.project.id,
            workspaceId: anonymousGuest.workspaceId,
            sha256: "a".repeat(64),
            mediaType: "application/vnd.delegate.dataset+json",
            bytes: new Uint8Array([123, 125]),
            size: 2,
          }),
        ),
        /studio storage is full/,
      );
      await newVersion(
        connected,
        theirs.project.id,
        theirs.runId,
        next(theirs, "Connected change"),
      );
      await setBytes(STUDIO_RETENTION.storageBudgetBytes);
      await expectDatabaseError(
        newVersion(connected, theirs.project.id, theirs.runId, {
          ...next(theirs, "Once more"),
          number: 2,
        }),
        /studio storage is full/,
      );
    } finally {
      await setBytes(before?.bytes ?? 0);
    }
  });

  it("keeps a byte counter in step with versions and datasets, so the budget needs no scan", async () => {
    const tenant = await guest();
    const read = async () => (await db.select().from(studioTotals))[0]?.bytes ?? 0;
    const start = await read();
    const { project, version } = await seedProject(tenant);
    const specBytes = Buffer.byteLength(JSON.stringify(version.spec));
    const afterVersion = await read();
    expect(afterVersion - start).toBeGreaterThan(specBytes * 0.8);
    expect(afterVersion - start).toBeLessThan(specBytes * 1.5);
    await as(tenant, (tx) =>
      tx.insert(studioBlobs).values({
        projectId: project.id,
        workspaceId: tenant.workspaceId,
        sha256: "d".repeat(64),
        mediaType: "application/vnd.delegate.dataset+json",
        bytes: new Uint8Array(1_000).fill(32),
        size: 1_000,
      }),
    );
    expect(await read()).toBe(afterVersion + 1_000);
    await db.delete(studioProjects).where(eq(studioProjects.id, project.id));
    expect(await read()).toBe(start);
    await expectDatabaseError(
      as(tenant, (tx) => tx.select().from(studioTotals)),
      /permission denied for table studio_totals/,
    );
  });

  it("refuses a version equal to its parent and a seventh stored dataset", async () => {
    const tenant = await guest();
    const { project, runId, version } = await seedProject(tenant);
    await expectDatabaseError(
      newVersion(tenant, project.id, runId, { number: 1, parentVersionId: version.id }),
      /studio version is unchanged/,
    );
    const blob = (index: number) =>
      as(tenant, (tx) =>
        tx.insert(studioBlobs).values({
          projectId: project.id,
          workspaceId: tenant.workspaceId,
          sha256: index.toString(16).padStart(64, "0"),
          mediaType: "application/vnd.delegate.dataset+json",
          bytes: new Uint8Array([123, 125]),
          size: 2,
        }),
      );
    for (let index = 0; index < STUDIO_LIMITS.blobsPerProject; index += 1) await blob(index);
    await expectDatabaseError(blob(99), /studio dataset limit reached/);
  });

  it("accepts a scaffold's first built version even when no model changed a word", async () => {
    const tenant = await guest();
    const project = await newProject(tenant);
    const runId = await newRun(tenant, "studio");
    const scaffold = await newVersion(tenant, project.id, runId, { status: "scaffold" });
    const built = await newVersion(tenant, project.id, runId, {
      number: 1,
      parentVersionId: scaffold.id,
    });
    expect(built).toMatchObject({ number: 1, specHash: scaffold.specHash, status: "checked" });
  });

  it("quota drain: a caller over its own limit never touches the shared windows", async () => {
    const batch = (ip: string) =>
      anonymous((tx) =>
        rowsOf(
          z.object({
            ordinal: z.number(),
            scope: z.string(),
            allowed: z.boolean(),
            refused: z.boolean(),
            used: z.number(),
          }),
          tx.execute(
            sql`select * from take_studio_quotas(${JSON.stringify([
              { scope: "ai.ip.hour", subject: ip, windowSeconds: 3600, limit: 2 },
              { scope: "ai.global.minute", subject: "drain-test", windowSeconds: 60, limit: 100 },
              { scope: "ai.global.day", subject: "drain-test", windowSeconds: 86400, limit: 100 },
            ])}::jsonb)`,
          ),
        ),
      );
    expect(await batch("203.0.113.7")).toMatchObject([
      { scope: "ai.ip.hour", allowed: true, used: 1 },
      { scope: "ai.global.minute", allowed: true, used: 1 },
      { scope: "ai.global.day", allowed: true, used: 1 },
    ]);
    await batch("203.0.113.7");
    for (let index = 0; index < 25; index += 1) await batch("203.0.113.7");
    const drained = await batch("203.0.113.7");
    expect(drained).toMatchObject([
      { scope: "ai.ip.hour", allowed: false, refused: true, used: 2 },
      { scope: "ai.global.minute", allowed: false, refused: false },
      { scope: "ai.global.day", allowed: false, refused: false, used: 2 },
    ]);
    expect((await batch("198.51.100.20"))[2]).toMatchObject({ allowed: true, used: 3 });
    await expectDatabaseError(
      anonymous((tx) => tx.execute(sql`select * from take_studio_quotas('[]'::jsonb)`)),
      /invalid studio quota batch/,
    );
  });

  it("keeps one usage row per subject and sweeps windows that have ended", async () => {
    await db.insert(studioUsage).values([
      {
        scope: "ai.ip.hour",
        subject: "sweep-me",
        windowStart: new Date(Date.now() - 3 * 3_600_000),
        used: 4,
        expiresAt: new Date(Date.now() - 2 * 3_600_000),
      },
    ]);
    await anonymous((tx) =>
      tx.execute(sql`select * from take_studio_quota('ai.ip.hour', 'sweep-me', 3600, 30, 1)`),
    );
    const rows = () => db.select().from(studioUsage).where(eq(studioUsage.subject, "sweep-me"));
    expect(await rows()).toMatchObject([{ used: 1 }]);
    await db.insert(studioUsage).values({
      scope: "ai.key-ip.minute",
      subject: "sweep-me",
      windowStart: new Date(Date.now() - 3 * 3_600_000),
      used: 9,
      expiresAt: new Date(Date.now() - 2 * 3_600_000),
    });
    const tenant = await guest();
    await as(tenant, (tx) => tx.execute(sql`select * from run_retention_sweep()`));
    expect(await rows()).toMatchObject([{ scope: "ai.ip.hour", used: 1 }]);
  });

  it("names the owner of a yielded build from the run row, never from a request", async () => {
    const tenant = await guest();
    const yielded = await newRun(tenant, "studio");
    const busy = await newRun(tenant, "studio");
    const other = await newRun(tenant, "company-xray");
    const marker = {
      type: "policy.decided",
      payload: {
        tool: "run.yield",
        decision: "allow",
        policyId: "durable-yield",
        reason: "Planned hand-off after 240 s inside one invocation.",
      },
    } as const;
    await as(tenant, async (tx) => {
      for (const runId of [yielded, other])
        await appendRunEvent(tx, { runId, workspaceId: tenant.workspaceId, ...marker });
      await appendRunEvent(tx, {
        runId: busy,
        workspaceId: tenant.workspaceId,
        ...marker,
        payload: { ...marker.payload, policyId: "durable-resume", tool: "run.resume" },
      });
    });
    const target = (runId: string) =>
      anonymous((tx) =>
        rowsOf(
          z.object({ workspace_id: z.uuid(), user_id: z.uuid(), mission: z.string() }),
          tx.execute(sql`select * from studio_continuation_target(${runId})`),
        ),
      );
    expect(await target(yielded)).toEqual([
      { workspace_id: tenant.workspaceId, user_id: tenant.userId, mission: "studio" },
    ]);
    expect(await target(busy)).toEqual([]);
    expect(await target(other)).toEqual([]);
    expect(await target("00000000-0000-4000-8000-000000000000")).toEqual([]);

    const [old] = await db
      .insert(runs)
      .values({
        workspaceId: tenant.workspaceId,
        mission: "studio",
        input: {},
        createdBy: tenant.userId,
        createdAt: new Date(Date.now() - 10 * 60_000),
      })
      .returning({ id: runs.id });
    const stalled = await anonymous((tx) =>
      rowsOf(
        z.object({ run_id: z.uuid(), user_id: z.uuid() }),
        tx.execute(sql`select * from list_stalled_studio_runs(500)`),
      ),
    );
    expect(stalled.length).toBeLessThanOrEqual(20);
    expect(stalled).toContainEqual({ run_id: old?.id, user_id: tenant.userId });
    expect(stalled.every((row) => row.run_id !== other && row.run_id !== yielded)).toBe(true);
  });

  it("hands the public reader the stored tables a published version names, and no others", async () => {
    const tenant = await guest();
    await connectGithub(tenant);
    const project = await newProject(tenant);
    const runId = await newRun(tenant, "studio");
    const named = "1".repeat(64);
    const blob = (sha256: string) =>
      as(tenant, (tx) =>
        tx.insert(studioBlobs).values({
          projectId: project.id,
          workspaceId: tenant.workspaceId,
          sha256,
          mediaType: "application/vnd.delegate.dataset+json",
          bytes: new Uint8Array([123, 125]),
          size: 2,
        }),
      );
    await blob(named);
    await blob("2".repeat(64));
    const spec: ProjectSpec = {
      ...sampleSpec(project.id),
      datasets: [
        {
          id: "walks",
          name: "Walks",
          blobSha256: named,
          bytes: 2,
          rows: 0,
          columns: [{ id: "day", label: "Day", type: "text" }],
        },
      ],
    };
    const version = await newVersion(tenant, project.id, runId, { spec });
    const target = { projectId: project.id, versionId: version.id, specHash: version.specHash };
    const shipRun = await approvedShipRun(tenant, target);
    const slug = publicationSlug();
    await as(tenant, (tx) => tx.execute(publishSql(target, shipRun, slug)));
    const blobs = await anonymous((tx) =>
      rowsOf(
        z.object({ sha256: z.string(), media_type: z.string() }),
        tx.execute(sql`select sha256, media_type from resolve_studio_publication_blobs(${slug})`),
      ),
    );
    expect(blobs).toEqual([{ sha256: named, media_type: "application/vnd.delegate.dataset+json" }]);
  });
});
