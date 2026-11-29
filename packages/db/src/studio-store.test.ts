import { randomUUID } from "node:crypto";

import {
  DATASET_BLOB_MEDIA_TYPE,
  STUDIO_QUOTAS,
  STUDIO_RETENTION,
  encodeDatasetTable,
  type DatasetTable,
  type NewVersion,
  type ProjectSpec,
  type PublicStudioReader,
  type QuotaStore,
  type StudioStore,
} from "@delegate/studio";
import { publicationSlug, sha256Hex, specHash } from "@delegate/studio/node";
import { createMemoryStudio, sampleSpec } from "@delegate/studio/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { appendRunEvent, createGuestWorkspace, type TenantTx, withTenant } from "./client";
import { approvals, githubInstallations, runs, studioTotals } from "./schema";
import {
  createDbQuotaStore,
  createDbStudioReader,
  createDbStudioStore,
  studioStoreRefusal,
  UNDISCLOSED_RUN_ID,
} from "./studio-store";
import { asAppLogin, createTestDb, type TestDb } from "./testing/pglite";

const OUTPUT_HASH = "b".repeat(64);
const DAY_MS = 86_400_000;

interface ShipTarget {
  projectId: string;
  versionId: string;
  specHash: string;
  outputHash: string;
  kitVersion: string;
}

interface Harness {
  store: StudioStore;
  reader: PublicStudioReader;
  quotas: QuotaStore;
  run(): Promise<string>;
  shipRun(target: ShipTarget): Promise<string>;
  connectGithub(login: string): Promise<void>;
  suspend(slug: string): Promise<void>;
  takedown(slug: string): Promise<void>;
  fillStorage(): Promise<() => Promise<void>>;
}

interface HarnessOptions {
  guest?: boolean;
  tinyStorage?: boolean;
}

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
let installation = 7_000;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

function asLogin<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, key, receiver) {
      const value: unknown = Reflect.get(object, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) =>
        asAppLogin(db, () => (value as (...inner: unknown[]) => Promise<unknown>)(...args));
    },
  });
}

function memoryHarness(options: HarnessOptions = {}): Harness {
  const memory = createMemoryStudio({
    guest: options.guest ?? true,
    ...(options.guest === false ? { githubLogin: "octocat" } : {}),
    ...(options.tinyStorage === true ? { storageBudgetBytes: 1 } : {}),
  });
  return {
    store: memory.store,
    reader: memory.reader,
    quotas: memory.quotas,
    run: () => {
      const runId = randomUUID();
      memory.registerRun(runId);
      return Promise.resolve(runId);
    },
    shipRun: () => Promise.resolve(randomUUID()),
    connectGithub: (login) => {
      memory.setGithubLogin(login);
      return Promise.resolve();
    },
    suspend: (slug) => {
      memory.suspend(slug, "Suspended for review");
      return Promise.resolve();
    },
    takedown: (slug) => {
      memory.takedown(slug, "Taken down by the operator");
      return Promise.resolve();
    },
    fillStorage: () => Promise.resolve(() => Promise.resolve()),
  };
}

async function dbHarness(options: HarnessOptions = {}): Promise<Harness> {
  const tenant = await asAppLogin(db, () => createGuestWorkspace(db));
  const inTenant = <T>(fn: (tx: TenantTx) => Promise<T>) =>
    asAppLogin(db, () => withTenant(db, tenant.userId, fn));
  const newRun = async (mission: string) => {
    const [run] = await inTenant((tx) =>
      tx
        .insert(runs)
        .values({ workspaceId: tenant.workspaceId, mission, input: {} })
        .returning({ id: runs.id }),
    );
    if (run === undefined) throw new Error("run not created");
    return run.id;
  };
  const connected = options.guest === false;
  const result: Harness = {
    store: asLogin(createDbStudioStore(db, tenant)),
    reader: asLogin(createDbStudioReader(db)),
    quotas: asLogin(createDbQuotaStore(db)),
    run: () => newRun("studio"),
    async shipRun(target) {
      const runId = await newRun("studio-ship");
      await inTenant(async (tx) => {
        const [approval] = await tx
          .insert(approvals)
          .values({
            runId,
            workspaceId: tenant.workspaceId,
            stepId: "approve",
            action: {
              kind: "studio-ship",
              specHash: target.specHash,
              outputHash: target.outputHash,
            },
          })
          .returning({ id: approvals.id });
        await tx.execute(sql`select resolve_approval(${approval?.id ?? ""}, 'approved')`);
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
            outputHash: target.outputHash,
            kitVersion: target.kitVersion,
            title: "Share the page",
            reason: "Publishing a public page always needs human approval",
            files: 3,
            bytes: 4_200,
            verdictArtifactId: "a1",
          },
        });
        await appendRunEvent(tx, {
          runId,
          workspaceId: tenant.workspaceId,
          type: "studio.ship.decided",
          payload: {
            approvalId: "ap_1",
            decision: "approved",
            decidedBy: { type: "guest", id: tenant.userId },
            specHash: target.specHash,
          },
        });
      });
      return runId;
    },
    async connectGithub(login) {
      installation += 1;
      await db.insert(githubInstallations).values({
        workspaceId: tenant.workspaceId,
        installationId: installation,
        accountLogin: login,
        accountType: "User",
        repositorySelection: "selected",
        githubUserId: 900_000 + installation,
        githubLogin: login,
      });
    },
    async suspend(slug) {
      await db.execute(
        sql`select takedown_studio_publication(${slug}, 'Suspended for review', false)`,
      );
    },
    async takedown(slug) {
      await db.execute(
        sql`select takedown_studio_publication(${slug}, 'Taken down by the operator')`,
      );
    },
    async fillStorage() {
      const [before] = await db.select().from(studioTotals);
      await db
        .insert(studioTotals)
        .values({ id: true, bytes: STUDIO_RETENTION.storageBudgetBytes })
        .onConflictDoUpdate({
          target: studioTotals.id,
          set: { bytes: STUDIO_RETENTION.storageBudgetBytes },
        });
      return async () => {
        await db
          .update(studioTotals)
          .set({ bytes: before?.bytes ?? 0 })
          .where(eq(studioTotals.id, true));
      };
    },
  };
  if (connected) await result.connectGithub("octocat");
  return result;
}

const KINDS: readonly (readonly [string, (options?: HarnessOptions) => Promise<Harness>])[] = [
  ["the memory fake", (options) => Promise.resolve(memoryHarness(options))],
  ["the Postgres store on PGlite", dbHarness],
];

function renamed(spec: ProjectSpec, name: string): ProjectSpec {
  return { ...spec, name };
}

function newVersion(
  projectId: string,
  runId: string,
  spec: ProjectSpec,
  parentVersionId: string | null,
  overrides: Partial<NewVersion> = {},
): NewVersion {
  return {
    id: randomUUID(),
    projectId,
    parentVersionId,
    runId,
    label: "A version",
    spec,
    specHash: specHash(spec),
    outputHash: OUTPUT_HASH,
    kitVersion: spec.kitVersion,
    mode: "fallback",
    status: "checked",
    checks: { passed: 3, failed: 0, warned: 0, skipped: 0 },
    ...overrides,
  };
}

async function seeded(h: Harness, name = "Paws of Leeds") {
  const projectId = randomUUID();
  const project = await h.store.createProject({ id: projectId, name, archetype: "landing" });
  if (!project.ok) throw new Error(`project refused: ${project.refusal}`);
  const runId = await h.run();
  const spec = sampleSpec(projectId);
  const version = await h.store.commitVersion(
    newVersion(projectId, runId, spec, null, { status: "scaffold", checks: null }),
  );
  if (!version.ok) throw new Error(`version refused: ${version.refusal}`);
  return { projectId, runId, spec, version: version.value };
}

function table(rows: number, seed = 0): DatasetTable {
  return {
    v: 1,
    columns: [
      { id: "day", label: "Day", type: "text" },
      { id: "walks", label: "Walks", type: "number" },
    ],
    rows: Array.from({ length: rows }, (_, index) => [`Day ${String(index + seed)}`, index]),
  };
}

function blob(rows: number, seed = 0) {
  const bytes = encodeDatasetTable(table(rows, seed));
  return { sha256: sha256Hex(bytes), mediaType: DATASET_BLOB_MEDIA_TYPE, bytes };
}

function oversizedSpec(projectId: string): ProjectSpec {
  const spec = sampleSpec(projectId);
  const filler = "Long sentences about dog walks in Leeds. ".repeat(60).slice(0, 2_000);
  const fill = (value: unknown): unknown =>
    typeof value === "string"
      ? filler
      : Array.isArray(value)
        ? value.map(fill)
        : value !== null && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, fill(inner)]))
          : value;
  const pages = spec.pages.map((page) => ({
    ...page,
    blocks: page.blocks.map((block) => ({
      ...block,
      slots: fill(block.slots) as typeof block.slots,
    })),
  }));
  const copies = [1, 2, 3].flatMap((copy) =>
    pages.map((page) => ({ ...page, id: `${page.id}-${String(copy)}` })),
  );
  return { ...spec, pages: [...pages, ...copies] };
}

describe.each(KINDS)("the studio store contract on %s", (_name, make) => {
  it("creates, lists and reads a project with its versions, head first in the list order", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    expect(version).toMatchObject({ number: 0, parentVersionId: null, status: "scaffold" });
    const next = await h.store.commitVersion(
      newVersion(projectId, runId, renamed(spec, "Paws of Leeds, walks"), version.id),
    );
    if (!next.ok) throw new Error(next.refusal);
    expect(next.value).toMatchObject({ number: 1, parentVersionId: version.id });
    const project = await h.store.getProject(projectId);
    expect(project).toMatchObject({
      id: projectId,
      status: "active",
      headVersionId: next.value.id,
      versions: 2,
      name: "Paws of Leeds, walks",
    });
    expect(project?.expiresAt).not.toBeNull();
    expect((await h.store.headVersion(projectId))?.spec.name).toBe("Paws of Leeds, walks");
    expect((await h.store.listVersions(projectId)).map((entry) => entry.number)).toEqual([0, 1]);
    expect((await h.store.getVersion(projectId, version.id))?.specHash).toBe(specHash(spec));
    expect((await h.store.listProjects(10)).map((entry) => entry.id)).toContain(projectId);
    expect(await h.store.getProject(randomUUID())).toBeNull();
  });

  it("commits a version once: the same id again returns the same version and writes the kit version", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    const draft = newVersion(projectId, runId, renamed(spec, "Twice"), version.id, {
      kitVersion: "0.9.0",
    });
    const first = await h.store.commitVersion(draft);
    const again = await h.store.commitVersion(draft);
    if (!first.ok || !again.ok) throw new Error("expected both commits to answer the version");
    expect(again.value.id).toBe(first.value.id);
    expect(first.value.kitVersion).toBe("0.9.0");
    expect(await h.store.listVersions(projectId)).toHaveLength(2);
  });

  it("refuses a fourth project for an anonymous guest", async () => {
    const h = await make();
    for (let index = 0; index < STUDIO_RETENTION.guest.projects; index += 1)
      expect(
        (await h.store.createProject({ id: randomUUID(), name: "P", archetype: "landing" })).ok,
      ).toBe(true);
    expect(
      await h.store.createProject({ id: randomUUID(), name: "P", archetype: "landing" }),
    ).toEqual({
      ok: false,
      refusal: "project_limit",
    });
  });

  it("refuses a version for a run it does not know", async () => {
    const h = await make();
    const { projectId, spec, version } = await seeded(h);
    expect(
      await h.store.commitVersion(
        newVersion(projectId, randomUUID(), renamed(spec, "X"), version.id),
      ),
    ).toEqual({ ok: false, refusal: "run_unknown" });
  });

  it("refuses a version equal to its parent, but not the first build after the scaffold", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    const first = await h.store.commitVersion(newVersion(projectId, runId, spec, version.id));
    if (!first.ok) throw new Error(first.refusal);
    expect(await h.store.commitVersion(newVersion(projectId, runId, spec, first.value.id))).toEqual(
      {
        ok: false,
        refusal: "unchanged",
      },
    );
  });

  it("moves the head back and forward without making a version, and refuses stale or foreign moves", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    const next = await h.store.commitVersion(
      newVersion(projectId, runId, renamed(spec, "Paws, second"), version.id),
    );
    if (!next.ok) throw new Error(next.refusal);
    const back = await h.store.moveHead(projectId, {
      versionId: version.id,
      expectedHeadId: next.value.id,
    });
    expect(back).toMatchObject({
      ok: true,
      value: { headVersionId: version.id, name: spec.name, versions: 2 },
    });
    expect((await h.store.headVersion(projectId))?.id).toBe(version.id);
    expect(await h.store.listVersions(projectId)).toHaveLength(2);
    expect(
      await h.store.moveHead(projectId, {
        versionId: next.value.id,
        expectedHeadId: next.value.id,
      }),
    ).toEqual({ ok: false, refusal: "stale_parent" });
    const other = await seeded(h, "Other");
    expect(
      await h.store.moveHead(projectId, {
        versionId: other.version.id,
        expectedHeadId: version.id,
      }),
    ).toEqual({ ok: false, refusal: "not_found" });
    const forward = await h.store.moveHead(projectId, {
      versionId: next.value.id,
      expectedHeadId: version.id,
    });
    expect(forward).toMatchObject({ ok: true, value: { headVersionId: next.value.id } });
    const running = await h.run();
    expect((await h.store.claimRun(projectId, running)).ok).toBe(true);
    expect(
      await h.store.moveHead(projectId, { versionId: version.id, expectedHeadId: next.value.id }),
    ).toEqual({ ok: false, refusal: "run_active" });
  });

  it("refuses a parent from another project", async () => {
    const h = await make();
    const mine = await seeded(h);
    const other = await seeded(h, "Other");
    expect(
      await h.store.commitVersion(
        newVersion(mine.projectId, mine.runId, renamed(mine.spec, "Y"), other.version.id),
      ),
    ).toEqual({ ok: false, refusal: "stale_parent" });
  });

  it("refuses a guest spec over 48 KB", async () => {
    const h = await make();
    const { projectId, runId, version } = await seeded(h);
    const spec = oversizedSpec(projectId);
    expect(new TextEncoder().encode(JSON.stringify(spec)).byteLength).toBeGreaterThan(49_152);
    expect(await h.store.commitVersion(newVersion(projectId, runId, spec, version.id))).toEqual({
      ok: false,
      refusal: "spec_too_large",
    });
  });

  it("refuses the version after the guest version cap", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    let parent = version.id;
    for (let number = 1; number < STUDIO_RETENTION.guest.versionsPerProject; number += 1) {
      const next = await h.store.commitVersion(
        newVersion(projectId, runId, renamed(spec, `Version ${String(number)}`), parent),
      );
      if (!next.ok) throw new Error(`version ${String(number)}: ${next.refusal}`);
      parent = next.value.id;
    }
    expect(
      await h.store.commitVersion(newVersion(projectId, runId, renamed(spec, "One more"), parent)),
    ).toEqual({ ok: false, refusal: "version_limit" });
  });

  it("refuses a version and a dataset once guest storage is full", async () => {
    const h = await make({ tinyStorage: true });
    const { projectId, runId, spec, version } = await seeded(h);
    const restore = await h.fillStorage();
    try {
      expect(
        await h.store.commitVersion(newVersion(projectId, runId, renamed(spec, "Z"), version.id)),
      ).toEqual({ ok: false, refusal: "storage_full" });
      expect(await h.store.putBlob(projectId, blob(3))).toEqual({
        ok: false,
        refusal: "storage_full",
      });
      expect(
        await h.store.createProject({ id: randomUUID(), name: "P", archetype: "landing" }),
      ).toEqual({
        ok: false,
        refusal: "storage_full",
      });
    } finally {
      await restore();
    }
  });

  it("stores datasets by hash, once, and refuses a seventh", async () => {
    const h = await make();
    const { projectId } = await seeded(h);
    const first = blob(4);
    expect(await h.store.putBlob(projectId, first)).toEqual({
      ok: true,
      value: { sha256: first.sha256 },
    });
    expect(await h.store.putBlob(projectId, first)).toEqual({
      ok: true,
      value: { sha256: first.sha256 },
    });
    expect(await h.store.getBlob(projectId, first.sha256)).toEqual(first.bytes);
    for (let seed = 1; seed < 6; seed += 1)
      expect((await h.store.putBlob(projectId, blob(4, seed * 10))).ok).toBe(true);
    expect(await h.store.putBlob(projectId, first)).toEqual({
      ok: true,
      value: { sha256: first.sha256 },
    });
    expect(await h.store.putBlob(projectId, blob(4, 99))).toEqual({
      ok: false,
      refusal: "blob_limit",
    });
    expect(await h.store.putBlob(randomUUID(), blob(2))).toEqual({
      ok: false,
      refusal: "not_found",
    });
  });

  it("claims one run at a time and lets the holder release it", async () => {
    const h = await make();
    const { projectId } = await seeded(h);
    const [first, second] = [await h.run(), await h.run()];
    expect((await h.store.claimRun(projectId, first)).ok).toBe(true);
    expect((await h.store.claimRun(projectId, first)).ok).toBe(true);
    expect(await h.store.claimRun(projectId, second)).toEqual({ ok: false, refusal: "run_active" });
    await h.store.releaseRun(projectId, second);
    expect((await h.store.getProject(projectId))?.activeRunId).toBe(first);
    await h.store.releaseRun(projectId, first);
    expect((await h.store.claimRun(projectId, second)).ok).toBe(true);
    expect(await h.store.claimRun(randomUUID(), second)).toEqual({
      ok: false,
      refusal: "not_found",
    });
  });

  it("archives a project so it no longer counts against the project limit", async () => {
    const h = await make();
    const ids: string[] = [];
    for (let index = 0; index < STUDIO_RETENTION.guest.projects; index += 1) {
      const id = randomUUID();
      ids.push(id);
      await h.store.createProject({ id, name: "P", archetype: "landing" });
    }
    expect(await h.store.archiveProject(ids[0] ?? "")).toBe(true);
    expect((await h.store.getProject(ids[0] ?? ""))?.status).toBe("archived");
    expect(
      (await h.store.createProject({ id: randomUUID(), name: "P", archetype: "landing" })).ok,
    ).toBe(true);
  });

  it("publishes an approved version once, refuses a guest, a second publish and a denied identity", async () => {
    const h = await make({ guest: false });
    const { projectId, runId, spec, version } = await seeded(h);
    const built = await h.store.commitVersion(
      newVersion(projectId, runId, renamed(spec, "Ready"), version.id),
    );
    if (!built.ok) throw new Error(built.refusal);
    const target = {
      projectId,
      versionId: built.value.id,
      specHash: built.value.specHash,
      outputHash: built.value.outputHash,
      kitVersion: built.value.kitVersion,
    };
    const shipRunId = await h.shipRun(target);
    const slug = publicationSlug();
    const publish = (run: string, at = slug) =>
      h.store.publish({
        ...target,
        runId: run,
        slug: at,
        expiresAt: new Date(Date.now() + 7 * DAY_MS),
      });
    const published = await publish(shipRunId);
    if (!published.ok) throw new Error(published.refusal);
    expect(published.value).toMatchObject({
      slug,
      status: "live",
      publishedByGithubLogin: "octocat",
    });
    expect(await publish(shipRunId, publicationSlug())).toEqual({
      ok: false,
      refusal: "not_authorised",
    });
    expect((await h.store.listPublications(projectId)).map((entry) => entry.slug)).toEqual([slug]);

    const resolved = await h.reader.resolvePublication(slug);
    expect(resolved?.spec.name).toBe("Ready");
    expect(resolved?.publication.outputHash).toBe(target.outputHash);

    await h.takedown(slug);
    expect(await h.reader.resolvePublication(slug)).toBeNull();
    expect(await publish(await h.shipRun(target), publicationSlug())).toEqual({
      ok: false,
      refusal: "identity_denied",
    });
  });

  it("refuses to publish a project with a suspended link", async () => {
    const h = await make({ guest: false });
    const { projectId, runId, spec, version } = await seeded(h);
    const built = await h.store.commitVersion(
      newVersion(projectId, runId, renamed(spec, "Ready"), version.id),
    );
    if (!built.ok) throw new Error(built.refusal);
    const target = {
      projectId,
      versionId: built.value.id,
      specHash: built.value.specHash,
      outputHash: built.value.outputHash,
      kitVersion: built.value.kitVersion,
    };
    const slug = publicationSlug();
    const expiresAt = new Date(Date.now() + 7 * DAY_MS);
    const first = await h.store.publish({
      ...target,
      runId: await h.shipRun(target),
      slug,
      expiresAt,
    });
    expect(first.ok).toBe(true);
    await h.suspend(slug);
    expect(
      await h.store.publish({
        ...target,
        runId: await h.shipRun(target),
        slug: publicationSlug(),
        expiresAt,
      }),
    ).toEqual({ ok: false, refusal: "not_authorised" });
  });

  it("refuses publishing for an anonymous guest", async () => {
    const h = await make();
    const { projectId, runId, spec, version } = await seeded(h);
    const built = await h.store.commitVersion(
      newVersion(projectId, runId, renamed(spec, "Ready"), version.id),
    );
    if (!built.ok) throw new Error(built.refusal);
    const target = {
      projectId,
      versionId: built.value.id,
      specHash: built.value.specHash,
      outputHash: built.value.outputHash,
      kitVersion: built.value.kitVersion,
    };
    expect(
      await h.store.publish({
        ...target,
        runId: await h.shipRun(target),
        slug: publicationSlug(),
        expiresAt: new Date(Date.now() + DAY_MS),
      }),
    ).toEqual({ ok: false, refusal: "not_authorised" });
  });

  it("takes quotas atomically and leaves shared counters untouched when one scope refuses", async () => {
    const h = await make();
    const subject = randomUUID();
    const rule = STUDIO_QUOTAS["ai.global.minute"];
    const shared = {
      scope: "ai.global.minute" as const,
      subject,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
    };
    const own = { scope: "ai.key-ip.minute" as const, subject, limit: 1, windowSeconds: 60 };
    const single = await h.quotas.take({ ...own, subject: `${subject}-single` });
    expect(single).toMatchObject({ allowed: true, used: 1, limit: 1, scope: "ai.key-ip.minute" });
    expect((await h.quotas.take({ ...own, subject: `${subject}-single` })).allowed).toBe(false);

    const granted = await h.quotas.takeAll([own, shared]);
    expect(granted.allowed).toBe(true);
    expect(granted.decisions.map((decision) => decision.used)).toEqual([1, 1]);
    const refused = await h.quotas.takeAll([own, shared]);
    expect(refused.allowed).toBe(false);
    expect(refused.refused).toMatchObject({ scope: "ai.key-ip.minute", allowed: false, used: 1 });
    expect(
      refused.decisions.map((decision) => [decision.scope, decision.used, decision.allowed]),
    ).toEqual([
      ["ai.key-ip.minute", 1, false],
      ["ai.global.minute", 1, true],
    ]);
    const after = await h.quotas.takeAll([shared]);
    expect(after.decisions[0]?.used).toBe(2);
    await expect(h.quotas.takeAll([])).rejects.toThrow();
  });

  it("issues AI keys whose hash is never read back and revokes them", async () => {
    const h = await make();
    const { projectId } = await seeded(h);
    const keyHash = sha256Hex("dpk_ABCDEFGH_secret");
    const created = await h.store.createAiKey({
      projectId,
      prefix: "dpk_ABCDEFGH",
      keyHash,
      origins: ["https://paws.example"],
      expiresAt: null,
    });
    if (!created.ok) throw new Error(created.refusal);
    expect(JSON.stringify(created.value)).not.toContain(keyHash);
    expect((await h.store.listAiKeys(projectId)).map((key) => key.prefix)).toEqual([
      "dpk_ABCDEFGH",
    ]);
    expect((await h.reader.resolveAiKey("dpk_ABCDEFGH", keyHash))?.projectId).toBe(projectId);
    expect(await h.store.revokeAiKey(created.value.id)).toBe(true);
    expect(await h.reader.resolveAiKey("dpk_ABCDEFGH", keyHash)).toBeNull();
  });
});

describe("the Postgres studio store beyond the shared contract", () => {
  it("moves the head only through studio_move_head, and records each move in the audit log", async () => {
    const tenant = await asAppLogin(db, () => createGuestWorkspace(db));
    const store = asLogin(createDbStudioStore(db, tenant));
    const runId = (
      await asAppLogin(db, () =>
        withTenant(db, tenant.userId, (tx) =>
          tx
            .insert(runs)
            .values({ workspaceId: tenant.workspaceId, mission: "studio", input: {} })
            .returning({ id: runs.id }),
        ),
      )
    )[0]?.id;
    if (runId === undefined) throw new Error("run not created");
    const ids = [randomUUID(), randomUUID()];
    const versions: string[] = [];
    for (const id of ids) {
      expect((await store.createProject({ id, name: "Paws", archetype: "landing" })).ok).toBe(true);
      const committed = await store.commitVersion(
        newVersion(id, runId, sampleSpec(id), null, { status: "scaffold", checks: null }),
      );
      if (!committed.ok) throw new Error(committed.refusal);
      versions.push(committed.value.id);
    }
    const [first, second] = ids;
    const [mine, theirs] = versions;
    if (first === undefined || second === undefined || mine === undefined || theirs === undefined)
      throw new Error("fixture");
    const outcome = await asAppLogin(db, () =>
      withTenant(db, tenant.userId, (tx) =>
        tx.execute(
          sql`select studio_move_head(${first}::uuid, ${theirs}::uuid, ${mine}::uuid) as outcome`,
        ),
      ),
    );
    expect(JSON.stringify(outcome)).toContain("not_found");
    expect((await store.getProject(first))?.headVersionId).toBe(mine);
    const stranger = await asAppLogin(db, () => createGuestWorkspace(db));
    const foreign = await asAppLogin(db, () =>
      withTenant(db, stranger.userId, (tx) =>
        tx.execute(
          sql`select studio_move_head(${first}::uuid, ${mine}::uuid, ${mine}::uuid) as outcome`,
        ),
      ),
    );
    expect(JSON.stringify(foreign)).toContain("not_found");
    const next = await store.commitVersion(
      newVersion(first, runId, renamed(sampleSpec(first), "Paws, again"), mine),
    );
    if (!next.ok) throw new Error(next.refusal);
    expect(
      await store.moveHead(first, { versionId: mine, expectedHeadId: next.value.id }),
    ).toMatchObject({ ok: true });
    const audited = await db.execute(
      sql`select count(*)::int as moves from audit_log
          where action = 'studio.head_moved' and target = ${`studio-project:${first}`}`,
    );
    expect(JSON.stringify(audited)).toContain('"moves":1');
  });

  it("frees a claim whose run already finished, and only then", async () => {
    const h = await dbHarness();
    const { projectId } = await seeded(h);
    const stuck = await h.run();
    const next = await h.run();
    expect((await h.store.claimRun(projectId, stuck)).ok).toBe(true);
    expect(await h.store.claimRun(projectId, next)).toEqual({ ok: false, refusal: "run_active" });
    await db.update(runs).set({ status: "failed" }).where(eq(runs.id, stuck));
    expect(await h.store.claimRun(projectId, next)).toMatchObject({
      ok: true,
      value: { activeRunId: next },
    });
  });

  it("does not claim a run on an archived project", async () => {
    const h = await dbHarness();
    const { projectId } = await seeded(h);
    expect(await h.store.archiveProject(projectId)).toBe(true);
    expect(await h.store.claimRun(projectId, await h.run())).toEqual({
      ok: false,
      refusal: "not_found",
    });
  });

  it("keeps every tenant inside its own workspace", async () => {
    const mine = await dbHarness();
    const theirs = await dbHarness();
    const { projectId, runId, spec, version } = await seeded(mine);
    expect(await theirs.store.getProject(projectId)).toBeNull();
    expect(await theirs.store.getVersion(projectId, version.id)).toBeNull();
    expect(await theirs.store.listVersions(projectId)).toEqual([]);
    expect(await theirs.store.claimRun(projectId, await theirs.run())).toEqual({
      ok: false,
      refusal: "not_found",
    });
    expect(
      await theirs.store.commitVersion(
        newVersion(projectId, runId, renamed(spec, "Theirs"), version.id),
      ),
    ).toMatchObject({ ok: false });
    expect(await theirs.store.putBlob(projectId, blob(2))).toEqual({
      ok: false,
      refusal: "not_found",
    });
    expect(await theirs.store.archiveProject(projectId)).toBe(false);
    expect((await mine.store.getProject(projectId))?.status).toBe("active");
  });

  it("resolves a share link anonymously with only the dataset tables its version names", async () => {
    const h = await dbHarness({ guest: false });
    const { projectId, runId, spec, version } = await seeded(h);
    const named = blob(5);
    const other = blob(5, 40);
    await h.store.putBlob(projectId, named);
    await h.store.putBlob(projectId, other);
    const withData: ProjectSpec = {
      ...renamed(spec, "Dashboard"),
      datasets: [
        {
          id: "walks",
          name: "Walks",
          blobSha256: named.sha256,
          bytes: named.bytes.byteLength,
          rows: 5,
          columns: table(1).columns,
        },
      ],
    };
    const built = await h.store.commitVersion(newVersion(projectId, runId, withData, version.id));
    if (!built.ok) throw new Error(built.refusal);
    const target = {
      projectId,
      versionId: built.value.id,
      specHash: built.value.specHash,
      outputHash: built.value.outputHash,
      kitVersion: built.value.kitVersion,
    };
    const slug = publicationSlug();
    const published = await h.store.publish({
      ...target,
      runId: await h.shipRun(target),
      slug,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    expect(published.ok).toBe(true);
    const resolved = await h.reader.resolvePublication(slug);
    expect([...(resolved?.datasets.keys() ?? [])]).toEqual([named.sha256]);
    expect(resolved?.datasets.get(named.sha256)).toEqual(table(5));
    expect(resolved?.publication.runId).toBe(UNDISCLOSED_RUN_ID);
    expect(resolved?.guest).toBe(true);
    expect(await h.reader.resolvePublication("not-a-slug")).toBeNull();
    const reporter = "c".repeat(64);
    expect(
      await h.reader.reportPublication({ slug, reporterHash: reporter, reason: "phishing" }),
    ).toEqual({
      recorded: true,
      suspended: false,
    });
  });

  it("reads the storage counter the triggers keep", async () => {
    const h = await dbHarness();
    const before = await h.quotas.storageBytes();
    await seeded(h);
    expect(await h.quotas.storageBytes()).toBeGreaterThan(before);
  });

  it("refuses a blob whose name is not the hash of its bytes", async () => {
    const h = await dbHarness();
    const { projectId } = await seeded(h);
    await expect(
      h.store.putBlob(projectId, { ...blob(2), sha256: "d".repeat(64) }),
    ).rejects.toThrow(/SHA-256/);
  });

  it("maps database errors to refusals by SQLSTATE and message, and nothing else", () => {
    const storage = Object.assign(new Error("anything"), { code: "53100" });
    expect(studioStoreRefusal(storage)).toBe("storage_full");
    expect(studioStoreRefusal(new Error("wrapped", { cause: storage }))).toBe("storage_full");
    expect(studioStoreRefusal(new Error("studio project limit reached: 3 of 3"))).toBe(
      "project_limit",
    );
    expect(studioStoreRefusal(new Error("studio project x is at version 4, not 3"))).toBe(
      "stale_parent",
    );
    expect(
      studioStoreRefusal(
        new Error('insert violates foreign key constraint "studio_versions_run_fk"'),
      ),
    ).toBe("run_unknown");
    expect(studioStoreRefusal(new Error("connection reset"))).toBeNull();
  });
});
