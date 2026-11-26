import { readFileSync } from "node:fs";
import path from "node:path";

import { fillCounts, PUBLIC_LINK_LIMITS } from "@delegate/studio";
import { publicationSlug, specHash } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { appendRunEvent, createGuestWorkspace, withTenant, type TenantTx } from "../client";
import { approvals, runs, studioProjects, studioVersions } from "../schema";
import {
  asAppLogin,
  asSessionRole,
  createTestDb,
  databaseErrorMessage,
  migrationsFolder,
  rowsOf,
  type TestDb,
} from "../testing/pglite";
import {
  listPublicLinks,
  PUBLIC_READER_FUNCTIONS,
  PUBLIC_READER_ROLE,
  publishPublicLink,
  removePublicLink,
  reportPublicLink,
  resolvedToPublicLink,
  resolvePublicLinkRow,
  restorePublicLink,
  STUDIO_PUBLIC_MIGRATION,
  sweepPublicLinks,
  takedownPublicLink,
} from "./index";

interface Tenant {
  userId: string;
  workspaceId: string;
}

const OUTPUT_HASH = "c".repeat(64);
const SCANNER = "1.0.0";
const SITE_LOGIN = "delegate_public_site_test";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
let address = 10;

async function applyPublicMigration(target: TestDb): Promise<void> {
  const present = await rowsOf(
    z.object({ name: z.string().nullable() }),
    target.execute(sql`select to_regclass('public.studio_public_links')::text as name`),
  );
  if (present[0]?.name !== null && present[0]?.name !== undefined) return;
  const text = readFileSync(path.join(migrationsFolder, `${STUDIO_PUBLIC_MIGRATION}.sql`), "utf8");
  for (const statement of text.split("--> statement-breakpoint"))
    if (statement.trim() !== "") await target.execute(sql.raw(statement));
}

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
  await applyPublicMigration(db);
  await db.execute(sql.raw(`create role ${SITE_LOGIN} login`));
  await db.execute(sql.raw(`grant ${PUBLIC_READER_ROLE} to ${SITE_LOGIN}`));
}, 120_000);

afterAll(async () => {
  await harness.client.close();
});

const nextAddress = () => {
  address += 1;
  return `203.0.113.${String(address)}`;
};

const guest = (): Promise<Tenant> => asAppLogin(db, () => createGuestWorkspace(db));

const as = <T>(tenant: Tenant, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));

const deniedError = (error: unknown) => databaseErrorMessage(error).includes("permission denied");

const asReader = <T>(fn: () => Promise<T>): Promise<T> => asSessionRole(db, SITE_LOGIN, fn);

async function newRun(
  tenant: Tenant,
  mission: string,
  options: { parentRunId?: string; forkedFromSeq?: number } = {},
): Promise<string> {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({
        workspaceId: tenant.workspaceId,
        mission,
        input: {},
        ...(options.parentRunId === undefined ? {} : { parentRunId: options.parentRunId }),
        ...(options.forkedFromSeq === undefined ? {} : { forkedFromSeq: options.forkedFromSeq }),
      })
      .returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

interface Target {
  projectId: string;
  versionId: string;
  specHash: string;
  kitVersion: string;
}

async function seedProject(tenant: Tenant, options: { status?: "scaffold" | "checked" } = {}) {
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
        outputHash: OUTPUT_HASH,
        kitVersion: spec.kitVersion,
        mode: "fallback",
        status: options.status ?? "checked",
        blocks: fillCounts(spec),
      })
      .returning(),
  );
  if (version === undefined) throw new Error("version not created");
  return {
    projectId: project.id,
    versionId: version.id,
    specHash: version.specHash,
    kitVersion: version.kitVersion,
  } satisfies Target;
}

interface RunOptions {
  decision?: "approved" | "rejected" | "none";
  verdict?: "publish" | "blocked" | "private-only";
  extraBlockedScan?: boolean;
  approvedOutputHash?: string;
  parentRunId?: string;
  forkedFromSeq?: number;
}

async function publicRun(tenant: Tenant, target: Target, options: RunOptions = {}) {
  const runId = await newRun(tenant, "studio-public", {
    ...(options.parentRunId === undefined ? {} : { parentRunId: options.parentRunId }),
    ...(options.forkedFromSeq === undefined ? {} : { forkedFromSeq: options.forkedFromSeq }),
  });
  await as(tenant, async (tx) => {
    const scan = (verdict: string) =>
      appendRunEvent(tx, {
        runId,
        workspaceId: tenant.workspaceId,
        type: "studio.public.scanned",
        stepId: "scan",
        payload: {
          scannerVersion: SCANNER,
          specHash: target.specHash,
          outputHash: OUTPUT_HASH,
          kitVersion: target.kitVersion,
          verdict,
          findings:
            verdict === "publish"
              ? []
              : [
                  {
                    rule: "credential-input",
                    path: "index.html",
                    pageId: null,
                    blockId: null,
                    evidence: "password",
                  },
                ],
        },
      });
    await scan(options.verdict ?? "publish");
    if (options.extraBlockedScan === true) await scan("blocked");
    if (options.decision === "none") return;
    const [approval] = await tx
      .insert(approvals)
      .values({
        runId,
        workspaceId: tenant.workspaceId,
        stepId: "approve",
        action: {
          kind: "studio-public",
          approvalId: "pub_1",
          projectId: target.projectId,
          versionId: target.versionId,
          specHash: target.specHash,
          outputHash: options.approvedOutputHash ?? OUTPUT_HASH,
          kitVersion: target.kitVersion,
        },
      })
      .returning({ id: approvals.id });
    await tx.execute(
      sql`select resolve_approval(${approval?.id ?? ""}, ${options.decision ?? "approved"})`,
    );
  });
  return runId;
}

function publish(tenant: Tenant, target: Target, runId: string, at = nextAddress()) {
  return publishPublicLink((work) => as(tenant, work), {
    ...target,
    runId,
    outputHash: OUTPUT_HASH,
    scannerVersion: SCANNER,
    slug: publicationSlug(),
    address: at,
  });
}

async function publishedLink(tenant?: Tenant, at?: string, project?: Target) {
  const owner = tenant ?? (await guest());
  const target = project ?? (await seedProject(owner));
  const runId = await publicRun(owner, target);
  const result = await publish(owner, target, runId, at);
  if (!result.ok) throw new Error(`not published: ${result.refusal}`);
  return { owner, target, runId, link: result.value };
}

describe("migration 0017: public links for guests", () => {
  it("publishes a scanned, approved kit version for 72 hours and resolves it for the reader role", async () => {
    const { link } = await publishedLink();
    expect(link.status).toBe("live");
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(
      PUBLIC_LINK_LIMITS.guestHours * 3_600_000,
    );
    const row = await asReader(() => resolvePublicLinkRow(db, link.slug));
    expect(row).not.toBeNull();
    if (row === null) return;
    expect(resolvedToPublicLink(row)).toMatchObject({ slug: link.slug, outputHash: OUTPUT_HASH });
    expect(row.spec).toMatchObject({ projectId: link.projectId });
  });

  it("refuses a version that is not a kit version of the project", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const runId = await publicRun(owner, target);
    const codeVersion = { ...target, versionId: "99999999-9999-4999-8999-999999999999" };
    expect(await publish(owner, codeVersion, runId)).toEqual({
      ok: false,
      refusal: "not_kit_version",
    });
    const scaffold = await seedProject(owner, { status: "scaffold" });
    const scaffoldRun = await publicRun(owner, scaffold);
    expect(await publish(owner, scaffold, scaffoldRun)).toEqual({
      ok: false,
      refusal: "not_kit_version",
    });
  });

  it("refuses without an approval, after a rejection, or for other bytes", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    for (const options of [
      { decision: "none" },
      { decision: "rejected" },
      { approvedOutputHash: "d".repeat(64) },
    ] satisfies RunOptions[]) {
      const runId = await publicRun(owner, target, options);
      expect(await publish(owner, target, runId)).toEqual({ ok: false, refusal: "not_approved" });
    }
  });

  it("refuses unless the recorded scan of these bytes passed, and any failing scan wins", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    for (const options of [
      { verdict: "blocked" },
      { verdict: "private-only" },
      { extraBlockedScan: true },
    ] satisfies RunOptions[]) {
      const runId = await publicRun(owner, target, options);
      expect(await publish(owner, target, runId)).toEqual({ ok: false, refusal: "not_approved" });
    }
  });

  it("refuses a child or forked run and a reused approval", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const parent = await newRun(owner, "studio-public");
    const child = await publicRun(owner, target, { parentRunId: parent });
    expect(await publish(owner, target, child)).toEqual({ ok: false, refusal: "not_approved" });
    const forked = await publicRun(owner, target, { parentRunId: parent, forkedFromSeq: 3 });
    expect(await publish(owner, target, forked)).toEqual({ ok: false, refusal: "not_approved" });
    const runId = await publicRun(owner, target);
    expect((await publish(owner, target, runId)).ok).toBe(true);
    expect(await publish(owner, target, runId)).toEqual({ ok: false, refusal: "not_approved" });
  });

  it("refuses another workspace's run and an anonymous caller", async () => {
    const owner = await guest();
    const other = await guest();
    const target = await seedProject(owner);
    const runId = await publicRun(owner, target);
    expect(await publish(other, target, runId)).toEqual({ ok: false, refusal: "not_found" });
    const anonymous = await publishPublicLink(
      (work) =>
        asAppLogin(db, () =>
          db.transaction(async (tx) => {
            await tx.execute(sql`set local role delegate_app`);
            return work(tx);
          }),
        ),
      {
        ...target,
        runId,
        outputHash: OUTPUT_HASH,
        scannerVersion: SCANNER,
        slug: publicationSlug(),
        address: nextAddress(),
      },
    );
    expect(anonymous).toEqual({ ok: false, refusal: "not_found" });
  });

  it("holds the live and daily limits per guest", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    const first = await publishedLink(owner, undefined, target);
    await publishedLink(owner, undefined, target);
    expect(await publish(owner, target, await publicRun(owner, target))).toEqual({
      ok: false,
      refusal: "guest_live_limit",
    });
    expect(await as(owner, (tx) => removePublicLink(tx, first.link.id))).toBe(true);
    const third = await publishedLink(owner, undefined, target);
    expect(await as(owner, (tx) => removePublicLink(tx, third.link.id))).toBe(true);
    expect(await publish(owner, target, await publicRun(owner, target))).toEqual({
      ok: false,
      refusal: "quota",
    });
  });

  it("holds the live and daily limits per address across many guest cookies", async () => {
    const shared = nextAddress();
    const links = [];
    for (let index = 0; index < PUBLIC_LINK_LIMITS.livePerAddress; index += 1)
      links.push(await publishedLink(undefined, shared));
    const fourth = await guest();
    const target = await seedProject(fourth);
    expect(await publish(fourth, target, await publicRun(fourth, target), shared)).toEqual({
      ok: false,
      refusal: "address_live_limit",
    });
    const first = links[0];
    if (first === undefined) throw new Error("no link");
    expect(await as(first.owner, (tx) => removePublicLink(tx, first.link.id))).toBe(true);
    expect((await publish(fourth, target, await publicRun(fourth, target), shared)).ok).toBe(true);
    const fifth = await guest();
    const again = await seedProject(fifth);
    const second = links[1];
    if (second === undefined) throw new Error("no link");
    await as(second.owner, (tx) => removePublicLink(tx, second.link.id));
    expect(await publish(fifth, again, await publicRun(fifth, again), shared)).toEqual({
      ok: false,
      refusal: "quota",
    });
  });

  it("refuses an unknown visitor address", async () => {
    const owner = await guest();
    const target = await seedProject(owner);
    expect(await publish(owner, target, await publicRun(owner, target), "unknown")).toEqual({
      ok: false,
      refusal: "quota",
    });
  });

  it("stops serving a link after 72 hours and the sweep marks it expired", async () => {
    const { link } = await publishedLink();
    await db.execute(
      sql`update studio_public_links set created_at = now() - interval '73 hours', expires_at = now() - interval '1 hour' where id = ${link.id}::uuid`,
    );
    expect(await asReader(() => resolvePublicLinkRow(db, link.slug))).toBeNull();
    const swept = await asSessionRole(db, "delegate_app_login", () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role delegate_app`);
        return sweepPublicLinks(tx);
      }),
    );
    expect(swept.expired).toBeGreaterThanOrEqual(1);
    const [row] = await rowsOf(
      z.object({ status: z.string() }),
      db.execute(sql`select status from studio_public_links where id = ${link.id}::uuid`),
    );
    expect(row?.status).toBe("expired");
  });

  it("refuses a stored link longer than 72 hours", async () => {
    const { link } = await publishedLink();
    await expect(
      db.execute(
        sql`update studio_public_links set expires_at = created_at + interval '73 hours' where id = ${link.id}::uuid`,
      ),
    ).rejects.toThrow();
  });

  it("suspends after three distinct reporters, counts one reporter once and blocks republishing", async () => {
    const { owner, target, link } = await publishedLink();
    const report = (reporter: string) =>
      asReader(() => reportPublicLink(db, { slug: link.slug, reporter, reason: "phishing" }));
    expect(await report("2001:db8:1:2::/64")).toMatchObject({ recorded: true, suspended: false });
    expect(await report("2001:db8:1:2::/64")).toMatchObject({ recorded: false, suspended: false });
    expect(await report("198.51.100.7")).toMatchObject({ recorded: true, suspended: false });
    expect(await report("198.51.100.8")).toMatchObject({ recorded: true, suspended: true });
    expect(await asReader(() => resolvePublicLinkRow(db, link.slug))).toBeNull();
    expect(await publish(owner, target, await publicRun(owner, target))).toEqual({
      ok: false,
      refusal: "suspended_project",
    });
    expect(await as(owner, (tx) => removePublicLink(tx, link.id))).toBe(false);
    const restored = await asSessionRole(db, "postgres", () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role delegate_maintenance`);
        return restorePublicLink(tx, link.slug);
      }),
    );
    expect(restored).toBe(true);
    const row = await asReader(() => resolvePublicLinkRow(db, link.slug));
    expect(row?.reports).toBe(0);
  });

  it("limits one reporter to five reports a day", async () => {
    const reporter = "198.51.100.200";
    const outcomes = [];
    for (let index = 0; index < 6; index += 1) {
      const { link } = await publishedLink();
      outcomes.push(
        await asReader(() => reportPublicLink(db, { slug: link.slug, reporter, reason: "scam" })),
      );
    }
    expect(outcomes.slice(0, 5).every((outcome) => outcome.recorded)).toBe(true);
    expect(outcomes[5]).toEqual({ recorded: false, suspended: false, limited: true });
  });

  it("lets only the maintenance role take a link down, which suspends the author's other links", async () => {
    const owner = await guest();
    const project = await seedProject(owner);
    const first = await publishedLink(owner, undefined, project);
    const second = await publishedLink(owner, undefined, project);
    await expect(
      as(owner, (tx) => takedownPublicLink(tx, first.link.slug, "phishing lure")),
    ).rejects.toSatisfy(deniedError);
    const done = await asSessionRole(db, "postgres", () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role delegate_maintenance`);
        return takedownPublicLink(tx, first.link.slug, "phishing lure");
      }),
    );
    expect(done).toBe(true);
    const links = await as(owner, (tx) => listPublicLinks(tx, second.target.projectId));
    expect(links[0]?.status).toBe("suspended");
  });

  it("lets only the author's workspace remove a link", async () => {
    const { owner, target, link } = await publishedLink();
    const stranger = await guest();
    expect(await as(stranger, (tx) => removePublicLink(tx, link.id))).toBe(false);
    expect(await as(stranger, (tx) => listPublicLinks(tx, target.projectId))).toEqual([]);
    expect(await as(owner, (tx) => removePublicLink(tx, link.id))).toBe(true);
    expect(await asReader(() => resolvePublicLinkRow(db, link.slug))).toBeNull();
  });

  it("gives the app no write grant and hides the address hash", async () => {
    const { owner, link } = await publishedLink();
    await expect(
      as(owner, (tx) =>
        tx.execute(sql`update studio_public_links set status = 'live' where id = ${link.id}::uuid`),
      ),
    ).rejects.toSatisfy(deniedError);
    await expect(
      as(owner, (tx) => tx.execute(sql`select address_hash from studio_public_links`)),
    ).rejects.toSatisfy(deniedError);
  });

  it("lets the public reader execute two functions and read nothing else", async () => {
    const tables = await rowsOf(
      z.object({ name: z.string(), readable: z.boolean() }),
      db.execute(
        sql`select c.relname as name,
                   has_table_privilege(${SITE_LOGIN}, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as readable
            from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'S')`,
      ),
    );
    expect(tables.length).toBeGreaterThan(20);
    expect(tables.filter((table) => table.readable).map((table) => table.name)).toEqual([]);
    const definers = await rowsOf(
      z.object({ signature: z.string() }),
      db.execute(
        sql`select p.oid::regprocedure::text as signature
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosecdef
              and has_function_privilege(${SITE_LOGIN}, p.oid, 'EXECUTE')
            order by 1`,
      ),
    );
    expect(definers.map((row) => row.signature).sort()).toEqual(
      [...PUBLIC_READER_FUNCTIONS].map((name) => name.replace(/, /g, ",")).sort(),
    );
    await expect(
      asReader(() => db.execute(sql`select * from studio_public_links`)),
    ).rejects.toSatisfy(deniedError);
  });

  it("is erased with the workspace", async () => {
    const { owner, link } = await publishedLink();
    await as(owner, (tx) =>
      tx.execute(sql`select delete_workspace_data(${owner.workspaceId}::uuid)`),
    );
    const [row] = await rowsOf(
      z.object({ count: z.coerce.number() }),
      db.execute(
        sql`select count(*) as count from studio_public_links where id = ${link.id}::uuid`,
      ),
    );
    expect(row?.count).toBe(0);
  });
});
