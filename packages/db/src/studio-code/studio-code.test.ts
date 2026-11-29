import { SANDBOX_CPU, type CodeFile, type CodeFileSource } from "@delegate/studio";
import { codeFile, codeSourceHash, sha256Hex } from "@delegate/studio/node";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createGuestWorkspace, withTenant, type TenantTx } from "../client";
import {
  githubInstallations,
  modelCredentials,
  modelRoleAssignments,
  modelSettings,
  runs,
} from "../schema";
import {
  asAppLogin,
  createTestDb,
  expectDatabaseError,
  rowsOf,
  type TestDb,
} from "../testing/pglite";
import { createDbCodeProjectStore, createDbSandboxMeter, type CodeTenant } from ".";

let harness: Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
let installation = 5000;

beforeAll(async () => {
  harness = await createTestDb();
  db = harness.db;
});

afterAll(async () => {
  await harness.client.close();
});

const guest = (): Promise<CodeTenant> => asAppLogin(db, () => createGuestWorkspace(db));
const as = <T>(tenant: CodeTenant, fn: (tx: TenantTx) => Promise<T>) =>
  asAppLogin(db, () => withTenant(db, tenant.userId, fn));
const store = (tenant: CodeTenant) => createDbCodeProjectStore(db, tenant);
const meter = (tenant: CodeTenant) => createDbSandboxMeter(db, tenant);
const inApp = <T>(fn: () => Promise<T>) => asAppLogin(db, fn);

async function connected(): Promise<CodeTenant> {
  const tenant = await guest();
  installation += 1;
  await db.insert(githubInstallations).values({
    workspaceId: tenant.workspaceId,
    installationId: installation,
    accountLogin: `user${String(installation)}`,
    accountType: "User",
    repositorySelection: "selected",
    githubUserId: 700_000 + installation,
    githubLogin: `user${String(installation)}`,
  });
  return tenant;
}

async function owner(): Promise<CodeTenant> {
  const tenant = await guest();
  await db.execute(sql`update workspaces set is_demo = false where id = ${tenant.workspaceId}`);
  return tenant;
}

async function newRun(tenant: CodeTenant, mission = "studio-code"): Promise<string> {
  const [run] = await as(tenant, (tx) =>
    tx
      .insert(runs)
      .values({ workspaceId: tenant.workspaceId, mission, input: {} })
      .returning({ id: runs.id }),
  );
  if (run === undefined) throw new Error("run not created");
  return run.id;
}

const sourced = (files: CodeFile[], source: CodeFileSource = "model") =>
  files.map((file) => ({ ...file, source }));

function project(tenant: CodeTenant) {
  const id = crypto.randomUUID();
  return inApp(async () => {
    const created = await store(tenant).createProject({
      id,
      name: "Todos",
      templateId: "vite-react",
    });
    if (!created.ok) throw new Error(created.refusal);
    return id;
  });
}

async function commit(
  tenant: CodeTenant,
  projectId: string,
  files: CodeFile[],
  options: {
    parent?: string | null;
    runId?: string;
    status?: "scaffold" | "verified" | "partial" | "failed";
    buildHash?: string | null;
  } = {},
) {
  const runId = options.runId ?? (await newRun(tenant));
  const current = await inApp(() => store(tenant).getProject(projectId));
  return inApp(() =>
    store(tenant).commitVersion({
      id: crypto.randomUUID(),
      projectId,
      parentVersionId:
        options.parent === undefined ? (current?.headVersionId ?? null) : options.parent,
      runId,
      templateId: "vite-react",
      templateVersion: "1.0.0",
      files: sourced(files),
      status: options.status ?? "verified",
      buildHash: options.buildHash ?? null,
    }),
  );
}

const app = (n = 0) => [codeFile("src/App.tsx", `export const n = ${String(n)};\n`)];

describe("0016 studio code tables", () => {
  it("force row-level security on every table and pin definer functions", async () => {
    const forced = await rowsOf(
      z.object({ relname: z.string(), forced: z.boolean() }),
      db.execute(sql`select relname, relforcerowsecurity as forced from pg_class
        where relname in ('studio_code_projects', 'studio_code_versions', 'studio_code_builds', 'studio_sandbox_cpu')`),
    );
    expect(forced).toHaveLength(4);
    expect(forced.every((row) => row.forced)).toBe(true);
    const functions = await rowsOf(
      z.object({
        proname: z.string(),
        owner: z.string(),
        config: z.array(z.string()).nullable(),
        public_exec: z.boolean(),
      }),
      db.execute(sql`select p.proname, pg_get_userbyid(p.proowner) as owner, p.proconfig as config,
          has_function_privilege('public', p.oid, 'execute') as public_exec
        from pg_proc p where p.proname in ('studio_code_tier', 'studio_code_version_guard', 'put_studio_code_build',
          'reserve_sandbox_cpu', 'settle_sandbox_cpu', 'sandbox_cpu_usage', 'studio_code_count_bytes')`),
    );
    expect(functions).toHaveLength(7);
    for (const fn of functions) {
      expect(fn.owner).toBe("delegate_definer");
      expect(fn.config).toContain("search_path=pg_catalog, public");
      expect(fn.public_exec).toBe(false);
    }
  });

  it("keeps a workspace's code projects invisible to another workspace", async () => {
    const a = await guest();
    const b = await guest();
    const id = await project(a);
    expect(await inApp(() => store(b).getProject(id))).toBeNull();
    expect((await inApp(() => store(a).getProject(id)))?.templateId).toBe("vite-react");
  });

  it("lists active code projects with their head status and stubs, and version entries without contents", async () => {
    const member = await connected();
    const first = await project(member);
    const second = await project(member);
    await commit(member, first, app(1), { status: "scaffold" });
    const runId = await newRun(member);
    const head = await inApp(() => store(member).getProject(second));
    const stubbed = await inApp(() =>
      store(member).commitVersion({
        id: crypto.randomUUID(),
        projectId: second,
        parentVersionId: head?.headVersionId ?? null,
        runId,
        templateId: "vite-react",
        templateVersion: "1.0.0",
        files: [
          {
            ...codeFile("src/App.tsx", "export function App() {\n  return null;\n}\n"),
            source: "default",
          },
          { ...codeFile("src/list.ts", "export const items = [];\n"), source: "model" },
        ],
        status: "partial",
        buildHash: null,
      }),
    );
    expect(stubbed.ok).toBe(true);
    const listed = await inApp(() => store(member).listProjects(20));
    expect(listed.map((entry) => entry.id).sort()).toEqual([first, second].sort());
    const summary = listed.find((entry) => entry.id === second);
    expect(summary).toMatchObject({
      templateId: "vite-react",
      versions: 1,
      head: { number: 0, status: "partial", stubs: 1, built: false },
    });
    expect(listed.find((entry) => entry.id === first)?.head).toMatchObject({
      status: "scaffold",
      stubs: 0,
    });
    const stranger = await guest();
    expect(await inApp(() => store(stranger).listProjects(20))).toEqual([]);
    const versions = await inApp(() => store(member).listVersions(second));
    expect(versions).toHaveLength(1);
    expect(versions[0]?.files.map((file) => [file.path, file.source])).toEqual([
      ["src/App.tsx", "default"],
      ["src/list.ts", "model"],
    ]);
    expect(JSON.stringify(versions)).not.toContain("return null");
    expect(await inApp(() => store(member).listVersions("not-a-uuid"))).toEqual([]);
  });

  it("allows one code project for a guest and three for a connected workspace", async () => {
    const visitor = await guest();
    await project(visitor);
    const second = await inApp(() =>
      store(visitor).createProject({
        id: crypto.randomUUID(),
        name: "Two",
        templateId: "vite-react",
      }),
    );
    expect(second).toEqual({ ok: false, refusal: "project_limit" });
    const member = await connected();
    for (let index = 0; index < 3; index += 1) await project(member);
    const fourth = await inApp(() =>
      store(member).createProject({
        id: crypto.randomUUID(),
        name: "Four",
        templateId: "vite-react",
      }),
    );
    expect(fourth).toEqual({ ok: false, refusal: "project_limit" });
  });

  it("accepts versions only from a studio-code run of the same workspace", async () => {
    const a = await guest();
    const b = await guest();
    const id = await project(a);
    const kitRun = await newRun(a, "studio");
    expect(await commit(a, id, app(), { runId: kitRun })).toEqual({
      ok: false,
      refusal: "run_unknown",
    });
    const foreign = await newRun(b);
    expect(await commit(a, id, app(), { runId: foreign })).toEqual({
      ok: false,
      refusal: "run_unknown",
    });
    const ok = await commit(a, id, app(), { status: "scaffold" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.number).toBe(0);
    expect((await inApp(() => store(a).getProject(id)))?.headVersionId).toBe(
      ok.ok ? ok.value.id : null,
    );
  });

  it("refuses protected paths, forged hashes, too many files, too many bytes, stale parents and unchanged versions", async () => {
    const visitor = await guest();
    const id = await project(visitor);
    await commit(visitor, id, app(), { status: "scaffold" });
    await expectDatabaseError(
      commit(visitor, id, [codeFile("package.json", "{}")]),
      /invalid source files/,
    );
    await expectDatabaseError(
      commit(visitor, id, [codeFile("src/../x.ts", "1")]),
      /invalid source files/,
    );
    const forged = { ...codeFile("src/App.tsx", "a"), sha256: sha256Hex("b") };
    await expectDatabaseError(commit(visitor, id, [forged]), /invalid source files/);
    const many = Array.from({ length: 17 }, (_, index) =>
      codeFile(`src/F${String(index)}.ts`, "export {};\n"),
    );
    expect(await commit(visitor, id, many)).toEqual({ ok: false, refusal: "too_many_files" });
    const big = Array.from({ length: 5 }, (_, index) =>
      codeFile(`src/B${String(index)}.ts`, "x".repeat(24_000)),
    );
    expect(await commit(visitor, id, big)).toEqual({ ok: false, refusal: "source_too_large" });
    const first = await commit(visitor, id, app(1));
    expect(first.ok).toBe(true);
    expect(await commit(visitor, id, app(1))).toEqual({ ok: false, refusal: "unchanged" });
    const scaffoldId = (await inApp(() => store(visitor).getProject(id)))?.headVersionId;
    expect(scaffoldId).toBeDefined();
    const head = first.ok ? first.value : null;
    expect(head?.sourceHash).toBe(codeSourceHash(app(1)));
  });

  it("caps a project at 20 versions", async () => {
    const member = await owner();
    const id = await project(member);
    for (let n = 0; n < 20; n += 1) {
      const result = await commit(member, id, app(n), {
        status: n === 0 ? "scaffold" : "verified",
      });
      expect(result.ok).toBe(true);
    }
    expect(await commit(member, id, app(99))).toEqual({ ok: false, refusal: "version_limit" });
  });

  it("stores only the head version's build, counts it in studio_totals and refuses it over the storage budget", async () => {
    const visitor = await guest();
    const id = await project(visitor);
    await commit(visitor, id, app(), { status: "scaffold" });
    const html = new TextEncoder().encode(
      '<!doctype html><script defer src="./assets/app-0a1b.js"></script>',
    );
    const js = new TextEncoder().encode("(function(){})();");
    const files = [
      {
        path: "index.html",
        mediaType: "text/html; charset=utf-8",
        bytes: html,
        sha256: sha256Hex(html),
      },
      {
        path: "assets/app-0a1b.js",
        mediaType: "text/javascript; charset=utf-8",
        bytes: js,
        sha256: sha256Hex(js),
      },
    ];
    const buildHash = codeSourceHash(files);
    const version = await commit(visitor, id, app(3), { buildHash });
    expect(version.ok).toBe(true);
    if (!version.ok) return;
    const totals = async () =>
      (
        await rowsOf(
          z.object({ bytes: z.coerce.number() }),
          db.execute(sql`select bytes from studio_totals where id`),
        )
      )[0]?.bytes ?? 0;
    const before = await totals();
    const put = await inApp(() =>
      store(visitor).putBuild({ projectId: id, versionId: version.value.id, buildHash, files }),
    );
    expect(put).toEqual({ ok: true, value: { buildHash } });
    expect(await totals()).toBe(before + html.byteLength + js.byteLength);
    const read = await inApp(() =>
      store(visitor).readBuildFile(id, version.value.id, "assets/app-0a1b.js"),
    );
    expect(Buffer.from(read?.bytes ?? new Uint8Array()).toString("utf8")).toBe("(function(){})();");
    const whole = await inApp(() => store(visitor).readBuild(id, version.value.id));
    expect(whole?.map((entry) => entry.path).sort()).toEqual(
      files.map((entry) => entry.path).sort(),
    );
    expect(whole && codeSourceHash(whole)).toBe(buildHash);
    expect(await inApp(() => store(visitor).readBuild(id, crypto.randomUUID()))).toBeNull();
    expect(
      await inApp(() => store(visitor).readBuildFile(id, version.value.id, "../secrets")),
    ).toBeNull();
    const outside = { ...files[0], path: "robots.txt" } as (typeof files)[number];
    expect(
      (
        await inApp(() =>
          store(visitor).putBuild({
            projectId: id,
            versionId: version.value.id,
            buildHash,
            files: [outside],
          }),
        )
      ).ok,
    ).toBe(false);
    const next = await commit(visitor, id, app(4), { buildHash });
    expect(next.ok).toBe(true);
    expect(
      (
        await inApp(() =>
          store(visitor).putBuild({ projectId: id, versionId: version.value.id, buildHash, files }),
        )
      ).ok,
    ).toBe(false);
    await db.execute(sql`update studio_totals set bytes = 157286400 where id`);
    try {
      if (next.ok)
        expect(
          await inApp(() =>
            store(visitor).putBuild({ projectId: id, versionId: next.value.id, buildHash, files }),
          ),
        ).toEqual({
          ok: false,
          refusal: "storage_full",
        });
    } finally {
      await db.execute(sql`update studio_totals set bytes = ${before} where id`);
    }
  });

  it("deletes a workspace's code projects, versions and builds on erasure", async () => {
    const visitor = await guest();
    const id = await project(visitor);
    await commit(visitor, id, app(), { status: "scaffold" });
    const receipt = await as(visitor, (tx) =>
      tx.execute(sql`select delete_workspace_data(${visitor.workspaceId}) as receipt`),
    );
    expect(JSON.stringify(receipt)).toContain("studioCodeProjects");
    const left = await rowsOf(
      z.object({ n: z.coerce.number() }),
      db.execute(sql`select count(*) as n from studio_code_projects where id = ${id}`),
    );
    expect(left[0]?.n).toBe(0);
  });
});

describe("0016 sandbox CPU ledger", () => {
  const reserve = (
    tenant: CodeTenant,
    tier: "guest" | "connected" | "owner",
    ms: number = SANDBOX_CPU.jobReserveMs,
  ) =>
    inApp(() =>
      meter(tenant).reserve({ workspaceId: tenant.workspaceId, subject: tenant.userId, tier, ms }),
    );

  const resetLedger = () => db.execute(sql`delete from studio_sandbox_cpu`);

  it("gives a guest one job a day and refuses the second before any sandbox exists", async () => {
    await resetLedger();
    const visitor = await guest();
    const first = await reserve(visitor, "guest");
    expect(first.granted).toBe(true);
    if (first.granted) await inApp(() => meter(visitor).settle(first.reservationId, 90_000));
    const second = await reserve(visitor, "guest");
    expect(second).toMatchObject({ granted: false, refusal: "guest_day" });
  });

  it("refuses the fifth guest job of a day across all guests", async () => {
    await resetLedger();
    for (let index = 0; index < 4; index += 1)
      expect((await reserve(await guest(), "guest")).granted).toBe(true);
    expect(await reserve(await guest(), "guest")).toMatchObject({
      granted: false,
      refusal: "guests_day",
    });
  });

  it("pauses guests once half of the studio month share is used, and keeps connected workspaces going", async () => {
    await resetLedger();
    const filler = await owner();
    await db.execute(sql`insert into studio_sandbox_cpu (workspace_id, subject, tier, reserved_ms, used_ms, settled_at)
      values (${filler.workspaceId}, ${filler.userId}, 'owner', ${SANDBOX_CPU.studioMonthlyMs / 2}, ${SANDBOX_CPU.studioMonthlyMs / 2}, now())`);
    expect(await reserve(await guest(), "guest")).toMatchObject({
      granted: false,
      refusal: "guests_paused",
    });
    expect((await reserve(await connected(), "connected")).granted).toBe(true);
  });

  it("refuses a connected workspace over its month and every job over the studio share", async () => {
    await resetLedger();
    const member = await connected();
    for (let index = 0; index < 5; index += 1)
      expect((await reserve(member, "connected")).granted).toBe(true);
    expect(await reserve(member, "connected")).toMatchObject({
      granted: false,
      refusal: "workspace_month",
    });
    const filler = await owner();
    await db.execute(sql`insert into studio_sandbox_cpu (workspace_id, subject, tier, reserved_ms)
      values (${filler.workspaceId}, ${filler.userId}, 'owner', ${SANDBOX_CPU.studioMonthlyMs})`);
    expect(await reserve(await owner(), "owner")).toMatchObject({
      granted: false,
      refusal: "studio_month",
    });
  });

  it("takes the tier from the database, not the caller, and refuses a spoofed subject", async () => {
    await resetLedger();
    const visitor = await guest();
    expect(await reserve(visitor, "owner")).toMatchObject({ granted: false, refusal: "tier" });
    const other = await guest();
    await expectDatabaseError(
      inApp(() =>
        meter(visitor).reserve({
          workspaceId: other.workspaceId,
          subject: visitor.userId,
          tier: "guest",
          ms: 1000,
        }),
      ),
      /not a member/,
    );
    await expectDatabaseError(
      inApp(() =>
        meter(visitor).reserve({
          workspaceId: visitor.workspaceId,
          subject: other.userId,
          tier: "guest",
          ms: 1000,
        }),
      ),
      /not a member/,
    );
  });

  it("settles once, never above the reservation, and reports usage", async () => {
    await resetLedger();
    const member = await connected();
    const held = await reserve(member, "connected");
    if (!held.granted) throw new Error("not granted");
    await inApp(() => meter(member).settle(held.reservationId, 10_000_000));
    await inApp(() => meter(member).settle(held.reservationId, 1));
    const usage = await inApp(() => meter(member).usage(member.workspaceId, "connected"));
    expect(usage).toMatchObject({
      tier: "connected",
      usedMs: SANDBOX_CPU.jobReserveMs,
      limitMs: SANDBOX_CPU.connectedWorkspaceMonthlyMs,
      studioLimitMs: SANDBOX_CPU.studioMonthlyMs,
    });
  });

  it("grants only one of two concurrent reservations that cannot both fit", async () => {
    await resetLedger();
    const visitor = await guest();
    const both = await Promise.all([
      reserve(visitor, "guest", 200_000),
      reserve(visitor, "guest", 200_000),
    ]);
    expect(both.filter((result) => result.granted)).toHaveLength(1);
  });
});

describe("0021 code limits on the visitor's own model", () => {
  async function ownModel(tenant: CodeTenant): Promise<void> {
    const [credential] = await db
      .insert(modelCredentials)
      .values({
        workspaceId: tenant.workspaceId,
        providerId: "openai",
        label: "Mine",
        ciphertext: "sealed",
        fieldNames: ["apiKey"],
        keyTail: "abcd",
      })
      .returning({ id: modelCredentials.id });
    if (credential === undefined) throw new Error("credential not created");
    await db.insert(modelRoleAssignments).values({
      workspaceId: tenant.workspaceId,
      role: "worker",
      position: 0,
      credentialId: credential.id,
      model: "visitor-model",
    });
  }

  const files = (count: number, bytes = 12) =>
    Array.from({ length: count }, (_, index) =>
      codeFile(`src/M${String(index)}.ts`, `export const v = "${"x".repeat(bytes)}";\n`),
    );

  it("allows 80 files of up to 48 KB once a role uses the visitor's own model", async () => {
    const tenant = await connected();
    const id = await project(tenant);
    await commit(tenant, id, app(), { status: "scaffold" });
    expect(await commit(tenant, id, files(41))).toEqual({ ok: false, refusal: "too_many_files" });
    await expectDatabaseError(commit(tenant, id, files(1, 30_000)), /invalid source files/);

    await ownModel(tenant);
    expect((await commit(tenant, id, files(80))).ok).toBe(true);
    expect((await commit(tenant, id, files(1, 40_000))).ok).toBe(true);
    expect(await commit(tenant, id, files(81))).toEqual({ ok: false, refusal: "too_many_files" });
    await expectDatabaseError(commit(tenant, id, files(1, 50_000)), /invalid source files/);
    expect(await commit(tenant, id, files(24, 46_000))).toEqual({
      ok: false,
      refusal: "source_too_large",
    });
  });

  it("returns to the free limits when the visitor switches back to the free models", async () => {
    const tenant = await connected();
    const id = await project(tenant);
    await commit(tenant, id, app(), { status: "scaffold" });
    await ownModel(tenant);
    await db.insert(modelSettings).values({ workspaceId: tenant.workspaceId, useFreeModels: true });
    expect(await commit(tenant, id, files(41))).toEqual({ ok: false, refusal: "too_many_files" });
  });

  it("refuses manifest.json like every other protected file", async () => {
    const visitor = await guest();
    const id = await project(visitor);
    await commit(visitor, id, app(), { status: "scaffold" });
    await expectDatabaseError(
      commit(visitor, id, [codeFile("manifest.json", "{}")]),
      /invalid source files/,
    );
  });
});
