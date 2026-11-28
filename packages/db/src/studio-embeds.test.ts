import { fillCounts, type BuildFile } from "@delegate/studio";
import { embedOutputHash, sha256Hex, specHash } from "@delegate/studio/node";
import { sampleSpec } from "@delegate/studio/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { appendRunEvent, createGuestWorkspace, withTenant, type TenantTx } from "./client";
import { approvals, runs, studioProjects, studioVersions } from "./schema";
import { createDbCodeProjectStore } from "./studio-code";
import { createDbEmbedStore, EMBED_READER_FUNCTIONS, resolveStudioEmbed } from "./studio-embeds";
import { PUBLIC_READER_ROLE } from "./studio-public";
import {
  asAppLogin,
  asSessionRole,
  createTestDb,
  databaseErrorMessage,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "./testing/pglite";

interface Tenant {
  userId: string;
  workspaceId: string;
}

const SITE_LOGIN = "delegate_embed_site_test";
const ORIGINS = ["https://shop.example.com"];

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

const guest = (): Promise<Tenant> => asAppLogin(db, () => createGuestWorkspace(db));
const as = <T>(tenant: Tenant, fn: (tx: TenantTx) => Promise<T>): Promise<T> =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));
const inApp = <T>(fn: () => Promise<T>) => asAppLogin(db, fn);
const store = (tenant: Tenant) => createDbEmbedStore(db, tenant);
const asReader = <T>(fn: () => Promise<T>): Promise<T> => asSessionRole(db, SITE_LOGIN, fn);
const denied = (error: unknown) => databaseErrorMessage(error).includes("permission denied");

function file(path: string, content: string, mediaType = "text/html; charset=utf-8"): BuildFile {
  const bytes = new TextEncoder().encode(content);
  return { path, mediaType, bytes, sha256: sha256Hex(bytes) };
}

const SITE = [
  file("index.html", "<!doctype html><title>Paws</title><p>Walks in Leeds</p>"),
  file("assets/kit.css", "body{margin:0}", "text/css; charset=utf-8"),
];

async function newRun(tenant: Tenant, mission: string, input: Record<string, unknown> = {}) {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: tenant.workspaceId, mission, input })
      .returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

async function kitProject(tenant: Tenant) {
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
        outputHash: embedOutputHash(SITE),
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

async function codeProject(tenant: Tenant, templateId: "vite-react" | "next-app") {
  const code = createDbCodeProjectStore(db, tenant);
  const projectId = crypto.randomUUID();
  const created = await inApp(() =>
    code.createProject({ id: projectId, name: "Todos", templateId }),
  );
  if (!created.ok) throw new Error(created.refusal);
  const runId = await newRun(tenant, "studio-code");
  const content = "export const x = 1;\n";
  const committed = await inApp(() =>
    code.commitVersion({
      id: crypto.randomUUID(),
      projectId,
      parentVersionId: null,
      runId,
      templateId,
      templateVersion: "1.0.0",
      files: [
        {
          path: "src/x.ts",
          content,
          sha256: sha256Hex(content),
          bytes: content.length,
          source: "model",
        },
      ],
      status: "verified",
      buildHash: "b".repeat(64),
    }),
  );
  if (!committed.ok) throw new Error(committed.refusal);
  return { projectId, versionId: committed.value.id };
}

interface ActivationRun {
  verdict?: "publish" | "blocked";
  approve?: boolean;
  approvedHash?: string;
  scannedHash?: string;
}

async function activationRun(
  tenant: Tenant,
  embedId: string,
  versionId: string,
  outputHash: string,
  options: ActivationRun = {},
) {
  const runId = await newRun(tenant, "studio-embed", { embedId, versionId });
  await as(tenant, async (tx) => {
    await appendRunEvent(tx, {
      runId,
      workspaceId: tenant.workspaceId,
      type: "studio.embed.scanned",
      stepId: "scan",
      payload: {
        embedId,
        versionId,
        outputHash: options.scannedHash ?? outputHash,
        scannerVersion: "1.0.0",
        verdict: options.verdict ?? "publish",
        findings: [],
      },
    });
    if (options.approve === false) return;
    const [approval] = await tx
      .insert(approvals)
      .values({
        runId,
        workspaceId: tenant.workspaceId,
        stepId: "approve",
        action: {
          kind: "studio-embed",
          approvalId: "emb_1",
          embedId,
          versionId,
          outputHash: options.approvedHash ?? outputHash,
        },
      })
      .returning({ id: approvals.id });
    await tx.execute(sql`select resolve_approval(${approval?.id ?? ""}, 'approved')`);
  });
  return runId;
}

async function pendingKitEmbed(tenant?: Tenant) {
  const owner = tenant ?? (await guest());
  const target = await kitProject(owner);
  const created = await inApp(() =>
    store(owner).create({
      projectId: target.projectId,
      kind: "static",
      versionId: target.versionId,
      deploymentUrl: null,
      origins: ORIGINS,
      createdBy: owner.userId,
    }),
  );
  if (!created.ok) throw new Error(created.refusal);
  return { owner, target, embed: created.value };
}

async function activeKitEmbed() {
  const pending = await pendingKitEmbed();
  const outputHash = embedOutputHash(SITE);
  const runId = await activationRun(
    pending.owner,
    pending.embed.id,
    pending.target.versionId,
    outputHash,
  );
  const active = await inApp(() =>
    store(pending.owner).activate({
      embedId: pending.embed.id,
      versionId: pending.target.versionId,
      outputHash,
      files: SITE,
      runId,
    }),
  );
  if (!active.ok) throw new Error(active.refusal);
  return { ...pending, outputHash, runId, embed: active.value };
}

const resolvedCount = async (embedId: string) =>
  (
    await rowsOf(
      z.object({ embed_id: z.uuid() }),
      db.execute(sql`select embed_id from resolve_studio_embed(${embedId}::uuid)`),
    )
  ).length;

const countOf = async (statement: ReturnType<typeof sql>) =>
  (await rowsOf(z.object({ count: z.coerce.number() }), db.execute(statement)))[0]?.count ?? 0;
const snapshotCount = (tenant: Tenant) =>
  countOf(
    sql`select count(*) as count from studio_embed_snapshots where workspace_id = ${tenant.workspaceId}::uuid`,
  );
const embedRows = (embedId: string) =>
  countOf(sql`select count(*) as count from studio_embeds where id = ${embedId}::uuid`);
const storedBytes = () => countOf(sql`select coalesce(sum(bytes), 0) as count from studio_totals`);
const bytesOf = (files: readonly BuildFile[]) =>
  files.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);

async function activate(
  tenant: Tenant,
  embedId: string,
  versionId: string,
  files: readonly BuildFile[],
) {
  const outputHash = embedOutputHash(files);
  const runId = await activationRun(tenant, embedId, versionId, outputHash);
  const active = await inApp(() =>
    store(tenant).activate({ embedId, versionId, outputHash, files, runId }),
  );
  if (!active.ok) throw new Error(active.refusal);
  return active.value;
}

describe("migration 0029: studio_embeds", () => {
  it("refuses a row with 11 origins with a check violation", async () => {
    const { owner, target } = await pendingKitEmbed();
    const eleven = Array.from({ length: 11 }, (_, index) => `https://site${String(index)}.example`);
    await expectDatabaseError(
      as(owner, (tx) =>
        tx.execute(
          sql`insert into studio_embeds (workspace_id, project_id, kind, version_id, origins, created_by)
              values (${owner.workspaceId}::uuid, ${target.projectId}::uuid, 'static',
                ${target.versionId}::uuid, array[${sql.join(
                  eleven.map((origin) => sql`${origin}`),
                  sql`, `,
                )}]::text[], ${owner.userId})`,
        ),
      ),
      /violates check constraint "studio_embeds_origins_count"/,
    );
    await expectDatabaseError(
      as(owner, (tx) =>
        tx.execute(
          sql`insert into studio_embeds (workspace_id, project_id, kind, version_id, origins, created_by)
              values (${owner.workspaceId}::uuid, ${target.projectId}::uuid, 'static',
                ${target.versionId}::uuid, array['https://*.example.com']::text[], ${owner.userId})`,
        ),
      ),
      /violates check constraint "studio_embeds_origins_format"/,
    );
  });

  it("creates a pending static embed for every visitor and keeps it out of resolve", async () => {
    const { owner, embed } = await pendingKitEmbed();
    expect(embed).toMatchObject({
      status: "pending",
      kind: "static",
      origins: ORIGINS,
      outputHash: null,
      createdBy: owner.userId,
    });
    expect(await resolvedCount(embed.id)).toBe(0);
    expect(await inApp(() => store(owner).listForProject(embed.projectId))).toHaveLength(1);
  });

  it("activates only with a passing scan and the owner's approval of the exact bytes", async () => {
    const { owner, target, embed } = await pendingKitEmbed();
    const outputHash = embedOutputHash(SITE);
    const activate = (runId: string, files: readonly BuildFile[] = SITE, hash = outputHash) =>
      inApp(() =>
        store(owner).activate({
          embedId: embed.id,
          versionId: target.versionId,
          outputHash: hash,
          files,
          runId,
        }),
      );
    const unapproved = await activationRun(owner, embed.id, target.versionId, outputHash, {
      approve: false,
    });
    expect(await activate(unapproved)).toEqual({ ok: false, refusal: "not_scanned" });
    const blocked = await activationRun(owner, embed.id, target.versionId, outputHash, {
      verdict: "blocked",
    });
    expect(await activate(blocked)).toEqual({ ok: false, refusal: "not_scanned" });
    const otherBytes = await activationRun(owner, embed.id, target.versionId, outputHash, {
      approvedHash: "c".repeat(64),
    });
    expect(await activate(otherBytes)).toEqual({ ok: false, refusal: "not_scanned" });
    const wrongMission = await newRun(owner, "studio-public", { embedId: embed.id });
    expect(await activate(wrongMission)).toEqual({ ok: false, refusal: "not_scanned" });

    const runId = await activationRun(owner, embed.id, target.versionId, outputHash);
    const tampered = [SITE[0], file("assets/kit.css", "body{display:none}")].filter(
      (entry): entry is BuildFile => entry !== undefined,
    );
    expect(await activate(runId, tampered)).toEqual({ ok: false, refusal: "hash_mismatch" });
    const active = await activate(runId);
    expect(active.ok && active.value).toMatchObject({ status: "active", outputHash });
    expect(await resolvedCount(embed.id)).toBe(1);
  });

  it("serves the snapshot to the public reader role, which can read no table", async () => {
    const { embed, outputHash } = await activeKitEmbed();
    const resolved = await asReader(() => resolveStudioEmbed(db, embed.id));
    expect(resolved).toEqual({
      embedId: embed.id,
      projectId: embed.projectId,
      kind: "static",
      origins: ORIGINS,
      outputHash,
      deploymentUrl: null,
    });
    const [served] = await asReader(() =>
      rowsOf(
        z.object({ media_type: z.string(), sha256: z.string() }),
        db.execute(
          sql`select media_type, sha256 from read_studio_embed_file(${embed.id}::uuid, 'assets/kit.css')`,
        ),
      ),
    );
    expect(served).toEqual({ media_type: "text/css; charset=utf-8", sha256: SITE[1]?.sha256 });
    await expect(asReader(() => db.execute(sql`select * from studio_embeds`))).rejects.toSatisfy(
      denied,
    );
    const definers = await rowsOf(
      z.object({ signature: z.string() }),
      db.execute(
        sql`select p.oid::regprocedure::text as signature
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosecdef and p.proname like '%embed%'
              and has_function_privilege(${SITE_LOGIN}, p.oid, 'EXECUTE')`,
      ),
    );
    expect(definers.map((row) => row.signature).sort()).toEqual(
      [...EMBED_READER_FUNCTIONS].map((name) => name.replace(/, /g, ",")).sort(),
    );
  });

  it("reads back a stored file through the store with its exact bytes", async () => {
    const { owner, embed } = await activeKitEmbed();
    const served = await inApp(() => store(owner).readPublicFile(embed.id, "index.html"));
    expect(served?.sha256).toBe(SITE[0]?.sha256);
    expect(served && sha256Hex(served.bytes)).toBe(SITE[0]?.sha256);
    expect(await inApp(() => store(owner).readPublicFile(embed.id, "missing.html"))).toBeNull();
  });

  it("resolves nothing for pending, blocked and revoked embeds", async () => {
    const pending = await pendingKitEmbed();
    expect(await resolvedCount(pending.embed.id)).toBe(0);
    const blocked = await inApp(() => store(pending.owner).setStatus(pending.embed.id, "blocked"));
    expect(blocked.ok && blocked.value.status).toBe("blocked");
    expect(await resolvedCount(pending.embed.id)).toBe(0);

    const { owner, embed, outputHash, runId, target } = await activeKitEmbed();
    expect(await resolvedCount(embed.id)).toBe(1);
    const revoked = await inApp(() => store(owner).setStatus(embed.id, "revoked"));
    expect(revoked.ok && revoked.value.status).toBe("revoked");
    expect(await resolvedCount(embed.id)).toBe(0);
    expect(await inApp(() => store(owner).readPublicFile(embed.id, "index.html"))).toBeNull();
    expect(
      await inApp(() =>
        store(owner).activate({
          embedId: embed.id,
          versionId: target.versionId,
          outputHash,
          files: SITE,
          runId,
        }),
      ),
    ).toEqual({ ok: false, refusal: "revoked" });
    expect(await inApp(() => store(owner).updateOrigins(embed.id, ["https://a.example"]))).toEqual({
      ok: false,
      refusal: "revoked",
    });
  });

  it("never lets the app make an embed active or change what it serves directly", async () => {
    const { owner, embed } = await pendingKitEmbed();
    await expectDatabaseError(
      as(owner, (tx) =>
        tx.execute(sql`update studio_embeds set status = 'active' where id = ${embed.id}`),
      ),
      /only a scanned and approved activation/,
    );
    await expect(
      as(owner, (tx) =>
        tx.execute(
          sql`insert into studio_embed_snapshots (workspace_id, output_hash, files, bytes)
              values (${owner.workspaceId}::uuid, ${"c".repeat(64)}, '{}'::jsonb, 1)`,
        ),
      ),
    ).rejects.toSatisfy(denied);
    await expect(
      as(owner, (tx) =>
        tx.execute(sql`update studio_embed_snapshots set files = '{}'::jsonb where true`),
      ),
    ).rejects.toSatisfy(denied);
    await expect(
      as(owner, (tx) => tx.execute(sql`select files from studio_embed_snapshots`)),
    ).rejects.toSatisfy(denied);
  });

  it("keeps workspaces apart", async () => {
    const { embed } = await pendingKitEmbed();
    const other = await guest();
    expect(await inApp(() => store(other).get(embed.id))).toBeNull();
    const [row] = await as(other, (tx) =>
      rowsOf(
        z.object({ count: z.coerce.number() }),
        tx.execute(sql`select count(*) as count from studio_embeds where id = ${embed.id}`),
      ),
    );
    expect(row?.count).toBe(0);
    expect(await inApp(() => store(other).setStatus(embed.id, "revoked"))).toEqual({
      ok: false,
      refusal: "not_found",
    });
  });

  it("refuses a sixth embed of one project and reports the quota", async () => {
    const { owner, target } = await pendingKitEmbed();
    for (let count = 1; count < 5; count += 1) {
      const created = await inApp(() =>
        store(owner).create({
          projectId: target.projectId,
          kind: "static",
          versionId: target.versionId,
          deploymentUrl: null,
          origins: ORIGINS,
          createdBy: owner.userId,
        }),
      );
      expect(created.ok).toBe(true);
    }
    const [quota] = await as(owner, (tx) =>
      rowsOf(
        z.object({ ok: z.boolean() }),
        tx.execute(
          sql`select studio_embed_quota_ok(${owner.workspaceId}::uuid, ${target.projectId}::uuid) as ok`,
        ),
      ),
    );
    expect(quota?.ok).toBe(false);
    expect(
      await inApp(() =>
        store(owner).create({
          projectId: target.projectId,
          kind: "static",
          versionId: target.versionId,
          deploymentUrl: null,
          origins: ORIGINS,
          createdBy: owner.userId,
        }),
      ),
    ).toEqual({ ok: false, refusal: "project_limit" });
  });

  it("embeds a Vite build statically, a server build only from its deployment", async () => {
    const vite = await guest();
    const viteProject = await codeProject(vite, "vite-react");
    const staticEmbed = await inApp(() =>
      store(vite).create({
        projectId: viteProject.projectId,
        kind: "static",
        versionId: viteProject.versionId,
        deploymentUrl: null,
        origins: ORIGINS,
        createdBy: vite.userId,
      }),
    );
    expect(staticEmbed.ok && staticEmbed.value.status).toBe("pending");

    const server = await guest();
    const serverProject = await codeProject(server, "next-app");
    expect(
      await inApp(() =>
        store(server).create({
          projectId: serverProject.projectId,
          kind: "static",
          versionId: serverProject.versionId,
          deploymentUrl: null,
          origins: ORIGINS,
          createdBy: server.userId,
        }),
      ),
    ).toEqual({ ok: false, refusal: "kind_mismatch" });
    const deployed = await inApp(() =>
      store(server).create({
        projectId: serverProject.projectId,
        kind: "deployment",
        versionId: null,
        deploymentUrl: "https://App.Example.com",
        origins: ORIGINS,
        createdBy: server.userId,
      }),
    );
    expect(deployed.ok && deployed.value).toMatchObject({
      status: "active",
      deploymentUrl: "https://app.example.com/",
      outputHash: null,
    });
    if (!deployed.ok) throw new Error(deployed.refusal);
    expect(await inApp(() => store(server).resolvePublic(deployed.value.id))).toMatchObject({
      kind: "deployment",
      deploymentUrl: "https://app.example.com/",
    });
    expect(await inApp(() => store(server).readPublicFile(deployed.value.id, "index.html"))).toBe(
      null,
    );
    expect(await inApp(() => store(server).setStatus(deployed.value.id, "blocked"))).toEqual({
      ok: false,
      refusal: "kind_mismatch",
    });
  });

  it("stores the bytes of one build once per workspace and charges them once", async () => {
    const { owner, target, embed } = await pendingKitEmbed();
    const before = await storedBytes();
    await activate(owner, embed.id, target.versionId, SITE);
    const twin = await inApp(() =>
      store(owner).create({
        projectId: target.projectId,
        kind: "static",
        versionId: target.versionId,
        deploymentUrl: null,
        origins: ["https://blog.example.com"],
        createdBy: owner.userId,
      }),
    );
    if (!twin.ok) throw new Error(twin.refusal);
    await activate(owner, twin.value.id, target.versionId, SITE);
    expect(await snapshotCount(owner)).toBe(1);
    expect((await storedBytes()) - before).toBe(bytesOf(SITE));

    await inApp(() => store(owner).setStatus(embed.id, "revoked"));
    expect(await snapshotCount(owner)).toBe(1);
    const served = await inApp(() => store(owner).readPublicFile(twin.value.id, "index.html"));
    expect(served?.sha256).toBe(SITE[0]?.sha256);
    await inApp(() => store(owner).setStatus(twin.value.id, "revoked"));
    expect(await snapshotCount(owner)).toBe(0);
    expect(await storedBytes()).toBe(before);
  });

  it("keeps one workspace's copy of a build out of another's", async () => {
    const first = await activeKitEmbed();
    const second = await activeKitEmbed();
    expect(second.outputHash).toBe(first.outputHash);
    expect(await snapshotCount(first.owner)).toBe(1);
    expect(await snapshotCount(second.owner)).toBe(1);
    await inApp(() => store(first.owner).setStatus(first.embed.id, "revoked"));
    const served = await inApp(() =>
      store(second.owner).readPublicFile(second.embed.id, "index.html"),
    );
    expect(served?.sha256).toBe(SITE[0]?.sha256);
  });

  it("frees the old bytes when an embed is pointed at another build", async () => {
    const { owner, target, embed } = await activeKitEmbed();
    const before = await storedBytes();
    const next = [
      file("index.html", "<!doctype html><title>Paws</title><p>Walks across Leeds</p>"),
    ];
    const moved = await activate(owner, embed.id, target.versionId, next);
    expect(moved.outputHash).toBe(embedOutputHash(next));
    expect(await snapshotCount(owner)).toBe(1);
    const served = await inApp(() => store(owner).readPublicFile(embed.id, "index.html"));
    expect(served?.sha256).toBe(next[0]?.sha256);
    expect(await inApp(() => store(owner).readPublicFile(embed.id, "assets/kit.css"))).toBeNull();
    expect((await storedBytes()) - before).toBe(bytesOf(next) - bytesOf(SITE));
  });

  it("is swept with an expired code project or an archived kit project, freeing its bytes", async () => {
    const owner = await guest();
    const vite = await codeProject(owner, "vite-react");
    const created = await inApp(() =>
      store(owner).create({
        projectId: vite.projectId,
        kind: "static",
        versionId: vite.versionId,
        deploymentUrl: null,
        origins: ORIGINS,
        createdBy: owner.userId,
      }),
    );
    if (!created.ok) throw new Error(created.refusal);
    const before = await storedBytes();
    const codeEmbed = await activate(owner, created.value.id, vite.versionId, SITE);
    expect((await storedBytes()) - before).toBe(bytesOf(SITE));
    const archived = await activeKitEmbed();
    const live = await activeKitEmbed();
    await db.execute(
      sql`update studio_code_projects set expires_at = now() - interval '1 minute' where id = ${vite.projectId}::uuid`,
    );
    await as(archived.owner, (tx) =>
      tx.execute(
        sql`update studio_projects set status = 'archived' where id = ${archived.embed.projectId}`,
      ),
    );
    await as(owner, (tx) => tx.execute(sql`select * from run_retention_sweep()`));
    expect(await embedRows(codeEmbed.id)).toBe(0);
    expect(await embedRows(archived.embed.id)).toBe(0);
    expect(await snapshotCount(owner)).toBe(0);
    expect(await snapshotCount(archived.owner)).toBe(0);
    expect(await embedRows(live.embed.id)).toBe(1);
    expect(await resolvedCount(live.embed.id)).toBe(1);
    expect(await snapshotCount(live.owner)).toBe(1);
  });

  it("stops resolving when the project is archived", async () => {
    const { owner, embed } = await activeKitEmbed();
    await as(owner, (tx) =>
      tx.execute(sql`update studio_projects set status = 'archived' where id = ${embed.projectId}`),
    );
    expect(await resolvedCount(embed.id)).toBe(0);
  });

  it("is erased with the workspace", async () => {
    const { owner, embed } = await activeKitEmbed();
    await as(owner, (tx) =>
      tx.execute(sql`select delete_workspace_data(${owner.workspaceId}::uuid)`),
    );
    const [row] = await rowsOf(
      z.object({ count: z.coerce.number() }),
      db.execute(sql`select count(*) as count from studio_embeds where id = ${embed.id}`),
    );
    expect(row?.count).toBe(0);
    expect(await snapshotCount(owner)).toBe(0);
  });
});
