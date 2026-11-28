import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { approvals, withTenant } from "@delegate/db";
import { ExportAiConfigSchema, STACKBLITZ_RUN_URL, type StudioMissionDeps } from "@delegate/studio";
import { exportHash, outputHash, sha256Hex } from "@delegate/studio/node";
import {
  createFakeChecker,
  createFakeCompiler,
  createFakePublishGate,
  createFakeStudioDeps,
  createSequentialIds,
  FAKE_KIT_VERSION,
  sampleSpec,
} from "@delegate/studio/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DelegateExportManifestSchema } from "@/lib/studio-ship/export";
import type { ShipRunView } from "@/lib/studio-ship/run-view";
import { connectGithub, pgShipStore, seedShipProject } from "@/lib/studio-ship/testing/pg-store";
import { readStoredZip } from "@/lib/studio-ship/zip";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { executeRun } from "../execute-run";
import { createRunRegistry } from "../run-registry";
import { appendEvent, getRunRecord, readAllEvents, type RunContext } from "../runs";
import { createRuntimeRunner } from "../runtime-runner";
import type { GuestSession } from "../session";
import { studioSession } from "./http";
import {
  handleExport,
  handleReportPublication,
  handleRevokePublication,
  handleShipDecision,
  handleShipRun,
  handleStartShip,
  type StudioShipParts,
} from "./ship-api";
import { createStudioShipApprovalWaiter, pendingStudioShipApproval } from "./ship-approval";
import { createStudioRun } from "./start-run";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  studioTestDeps,
  studioTestRequest,
} from "./testing";

let app: AppDatabase;
const scratch = mkdtempSync(path.join(tmpdir(), "studio-export-"));

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function browser(): Promise<{ session: GuestSession; cookie: string }> {
  const studio = await studioSession(
    studioTestRequest("/api/studio/projects", { method: "POST" }),
    studioTestDeps(app),
    { write: true },
  );
  if (studio instanceof Response) throw new Error("expected a session");
  return {
    session: studio.session,
    cookie: String(studio.headers["Set-Cookie"]).split(";")[0] ?? "",
  };
}

function call(
  pathName: string,
  cookie: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  return studioTestRequest(pathName, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      cookie,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

describe("ship API while Studio is off", () => {
  it("answers 404 for every way out", async () => {
    const deps = studioTestDeps(app);
    const project = "11111111-1111-4111-8111-111111111111";
    const slug = "s".repeat(22);
    for (const response of [
      await handleExport(
        call(`/api/studio/projects/${project}/export`, ""),
        project,
        deps,
        STUDIO_OFF,
      ),
      await handleStartShip(call("/x", "", { body: {} }), project, deps, STUDIO_OFF),
      await handleShipDecision(call("/x", "", { body: {} }), project, deps, STUDIO_OFF),
      await handleShipRun(call("/x", ""), project, deps, STUDIO_OFF),
      await handleReportPublication(call("/x", "", { body: {} }), slug, deps, STUDIO_OFF),
      await handleRevokePublication(call("/x", "", { method: "DELETE" }), slug, deps, STUDIO_OFF),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "not_available" } });
    }
  });
});

describe("download zip and Open in StackBlitz", () => {
  async function memoryProject() {
    const fake = createFakeStudioDeps({ guest: true });
    const projectId = "55555555-5555-4555-8555-555555555555";
    const spec = {
      ...sampleSpec(projectId),
      name: "Paws of Leeds: walks & care",
      aiFeatures: [],
      assistant: { enabled: true },
    };
    await fake.store.createProject({
      id: projectId,
      name: "Paws of Leeds: walks & care",
      archetype: "landing",
    });
    fake.memory.registerRun("33333333-3333-4333-8333-333333333333");
    const compiled = createFakeCompiler().compile(spec, "preview");
    if (!compiled.ok) throw new Error("expected a compile");
    const committed = await fake.store.commitVersion({
      id: "44444444-4444-4444-8444-444444444444",
      projectId,
      parentVersionId: null,
      runId: "33333333-3333-4333-8333-333333333333",
      label: "First version",
      spec,
      specHash: compiled.manifest.specHash,
      outputHash: compiled.manifest.outputHash,
      kitVersion: FAKE_KIT_VERSION,
      mode: "fallback",
      status: "checked",
      checks: null,
    });
    if (!committed.ok) throw new Error("expected a version");
    const parts: StudioShipParts = {
      store: () => fake.store,
      reader: () => fake.memory.reader,
      quotas: () => fake.quotas,
      compiler: () => createFakeCompiler(),
      checker: () => createFakeChecker(),
    };
    return { fake, projectId, parts, version: committed.value };
  }

  it("streams a zip that the system unzip opens, whose hashes equal delegate.json", async () => {
    const { projectId, parts, version } = await memoryProject();
    const { cookie } = await browser();
    const response = await handleExport(
      call(`/api/studio/projects/${projectId}/export`, cookie, {
        headers: { "x-forwarded-host": "studio.example.com", "x-forwarded-proto": "https" },
      }),
      projectId,
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="paws-of-leeds-walks-care.zip"',
    );
    const zip = new Uint8Array(await response.arrayBuffer());
    const file = path.join(scratch, "site.zip");
    writeFileSync(file, zip);
    const tested = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
    expect(tested.status).toBe(0);
    expect(tested.stdout).toContain("No errors detected");
    const out = path.join(scratch, "site");
    expect(spawnSync("unzip", ["-q", "-o", file, "-d", out]).status).toBe(0);

    const manifest = DelegateExportManifestSchema.parse(
      JSON.parse(readFileSync(path.join(out, "delegate.json"), "utf8")),
    );
    const entries = readStoredZip(zip)
      .map((entry) => entry.path)
      .sort();
    expect(manifest.files.map((entry) => entry.path)).toEqual(
      entries.filter((entry) => entry !== "delegate.json"),
    );
    for (const entry of manifest.files) {
      const bytes = readFileSync(path.join(out, entry.path));
      expect(sha256Hex(bytes), entry.path).toBe(entry.sha256);
      expect(bytes.byteLength).toBe(entry.bytes);
    }
    expect(manifest.exportHash).toBe(exportHash(manifest.files));
    expect(manifest).toMatchObject({
      specHash: version.specHash,
      outputHash: version.outputHash,
      kitVersion: FAKE_KIT_VERSION,
      checks: { gate: "pass" },
    });

    const ai = ExportAiConfigSchema.parse(
      JSON.parse(readFileSync(path.join(out, "delegate-ai.json"), "utf8")),
    );
    expect(ai).toEqual({
      v: 1,
      gateway: "https://studio.example.com/api/studio/ai/v1",
      projectId,
      key: null,
    });
    expect(outputHash(manifest.files)).toBe(version.outputHash);

    const readme = readFileSync(path.join(out, "README.md"), "utf8");
    expect(readme).toContain("delegate-ai.json");
    expect(readme).toContain("create a key");
    expect(readme).toContain("origin");
  });

  it("caps downloads per workspace an hour with designed copy", async () => {
    const { projectId, parts, fake } = await memoryProject();
    const { cookie, session } = await browser();
    for (let index = 0; index < 30; index += 1)
      await fake.quotas.take({
        scope: "export.workspace.hour",
        subject: session.workspaceId,
        limit: 30,
        windowSeconds: 3600,
      });
    const response = await handleExport(
      call(`/api/studio/projects/${projectId}/export`, cookie),
      projectId,
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).not.toBeNull();
    expect(await response.json()).toMatchObject({ error: { code: "rate_limited" } });
  });

  it("hands the browser a StackBlitz form with the html template and every text file; the server sends nothing", async () => {
    const { projectId, parts } = await memoryProject();
    const { cookie } = await browser();
    const response = await handleExport(
      call(`/api/studio/projects/${projectId}/export?format=stackblitz`, cookie),
      projectId,
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(response.status).toBe(200);
    const form = (await response.json()) as {
      action: string;
      method: string;
      target: string;
      fields: Record<string, string>;
    };
    expect(form).toMatchObject({ action: STACKBLITZ_RUN_URL, method: "post", target: "_blank" });
    expect(form.fields["project[template]"]).toBe("html");
    expect(form.fields["project[title]"]).toBe("Paws of Leeds: walks & care");
    expect(form.fields["project[files][index.html]"]).toContain("<!doctype html>");
    expect(form.fields["project[files][assets/kit.js]"]).toBeDefined();
  });

  it("answers 404 for a project this session cannot see", async () => {
    const { parts } = await memoryProject();
    const { cookie } = await browser();
    const other = "99999999-9999-4999-8999-999999999999";
    const response = await handleExport(
      call(`/api/studio/projects/${other}/export`, cookie),
      other,
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(response.status).toBe(404);
  });
});

describe("share links through the real wiring", () => {
  function wired(
    options: { login?: string; finder?: boolean; registry?: boolean; now?: () => Date } = {},
  ) {
    const runner = createRuntimeRunner({ env: {} });
    const studio = (deps: { app: AppDatabase; ctx: RunContext }): StudioMissionDeps => ({
      compiler: createFakeCompiler(),
      scaffolder: createFakeStudioDeps().scaffolder,
      checker: createFakeChecker(),
      gate: createFakePublishGate(),
      store: pgShipStore(deps.app, { userId: deps.ctx.userId, workspaceId: deps.ctx.workspaceId }),
      quotas: createFakeStudioDeps().quotas,
      newId: createSequentialIds(),
      ...(options.login === undefined ? {} : { connectedGithubLogin: options.login }),
    });
    return studioTestDeps(app, runner, {
      studio: (db, ctx) => Promise.resolve(studio({ app: db, ctx })),
      ...(options.finder === true
        ? {
            shipInstallations: () => () =>
              Promise.resolve({ installationId: 1, collaborator: options.login ?? "octocat" }),
          }
        : {}),
      ...(options.registry === true ? { registry: createRunRegistry() } : {}),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  async function start(deps: ApiDeps, cookie: string, projectId: string, versionId: string) {
    const response = await handleStartShip(
      call(`/api/studio/projects/${projectId}/ship`, cookie, {
        body: { target: "share", versionId, expiresInDays: 7 },
      }),
      projectId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(202);
    return ((await response.json()) as { runId: string }).runId;
  }

  async function view(deps: ApiDeps, cookie: string, runId: string): Promise<ShipRunView> {
    const response = await handleShipRun(
      call(`/api/studio/ship/${runId}`, cookie),
      runId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    return (await response.json()) as ShipRunView;
  }

  async function until<T>(read: () => Promise<T | null>): Promise<T> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const value = await read();
      if (value !== null) return value;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("timed out waiting");
  }

  async function publications(session: GuestSession, projectId: string) {
    return pgShipStore(app, session).listPublications(projectId);
  }

  it("ends a guest's share run not_authorised with no approval request, even with an installation finder", async () => {
    const { session, cookie } = await browser();
    const seeded = await seedShipProject(app, session, sampleSpec);
    const deps = wired({ finder: true });
    const runId = await start(deps, cookie, seeded.projectId, seeded.versionId);
    await Promise.all(deps.tasks.splice(0).map((task) => task()));
    const shown = await view(deps, cookie, runId);
    expect(shown.state).toBe("not_authorised");
    const events = await readAllEvents(app, session.userId, runId);
    expect(events.map((event) => event.type)).not.toContain("studio.ship.requested");
    expect(await pendingStudioShipApproval(app, session.userId, runId)).toBeNull();
  });

  it("waits for the author, publishes nothing before the decision, then publishes exactly the approved bytes", async () => {
    const { session, cookie } = await browser();
    await connectGithub(app, session);
    const seeded = await seedShipProject(app, session, sampleSpec);
    const deps = wired({ login: "octocat", finder: true });
    const runId = await start(deps, cookie, seeded.projectId, seeded.versionId);
    const running = Promise.all(deps.tasks.splice(0).map((task) => task()));
    const pending = await until(() => pendingStudioShipApproval(app, session.userId, runId));
    expect(await publications(session, seeded.projectId)).toEqual([]);
    const shown = await view(deps, cookie, runId);
    expect(shown.state).toBe("awaiting_approval");
    expect(shown.request?.specHash).toBe(pending.action.specHash);

    const forged = await handleShipDecision(
      call(`/api/studio/ship/${runId}/decision`, cookie, {
        body: { decision: "approved", specHash: "0".repeat(64) },
      }),
      runId,
      deps,
      STUDIO_ON,
    );
    expect(forged.status).toBe(409);
    for (const headers of [{ authorization: "Bearer dlg_x" }, { origin: "https://evil.example" }]) {
      const refused = await handleShipDecision(
        call(`/api/studio/ship/${runId}/decision`, cookie, {
          body: { decision: "approved", specHash: pending.action.specHash },
          headers,
        }),
        runId,
        deps,
        STUDIO_ON,
      );
      expect(refused.status, JSON.stringify(headers)).toBe(403);
    }
    expect(await publications(session, seeded.projectId)).toEqual([]);

    const decided = await handleShipDecision(
      call(`/api/studio/ship/${runId}/decision`, cookie, {
        body: { decision: "approved", specHash: pending.action.specHash },
      }),
      runId,
      deps,
      STUDIO_ON,
    );
    expect(decided.status).toBe(200);
    await running;
    const live = await publications(session, seeded.projectId);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({
      runId,
      specHash: pending.action.specHash,
      outputHash: pending.action.outputHash,
      status: "live",
      publishedByGithubLogin: "octocat",
    });
    expect((await view(deps, cookie, runId)).state).toBe("published");

    const revoked = await handleRevokePublication(
      call(
        `/api/studio/publications/${live[0]?.slug ?? ""}?projectId=${seeded.projectId}`,
        cookie,
        {
          method: "DELETE",
        },
      ),
      live[0]?.slug ?? "",
      deps,
      STUDIO_ON,
      {
        store: (db, owner) => pgShipStore(db, owner),
        reader: () => {
          throw new Error("unused");
        },
        quotas: () => createFakeStudioDeps().quotas,
        compiler: () => createFakeCompiler(),
        checker: () => createFakeChecker(),
      },
    );
    expect(revoked.status).toBe(200);
    expect((await publications(session, seeded.projectId))[0]?.status).toBe("revoked");
  });

  it("is refused by Postgres when the decided event was appended without resolving the approvals row", async () => {
    const { session } = await browser();
    await connectGithub(app, session);
    const seeded = await seedShipProject(app, session, sampleSpec);
    const created = await createStudioRun(
      app,
      session,
      {
        missionId: "studio-ship",
        input: {
          target: "share",
          projectId: seeded.projectId,
          versionId: seeded.versionId,
          expiresInDays: 7,
        },
      },
      wired(),
    );
    if (!created.ok) throw new Error("expected a run");
    const ctx = created.run.ctx;
    const compiled = createFakeCompiler().compile(seeded.spec, "preview");
    if (!compiled.ok) throw new Error("expected a compile");
    const hashes = {
      specHash: compiled.manifest.specHash,
      outputHash: compiled.manifest.outputHash,
      kitVersion: FAKE_KIT_VERSION,
    };
    const request = {
      approvalId: "ship_forged",
      target: "share" as const,
      projectId: seeded.projectId,
      versionId: seeded.versionId,
      ...hashes,
      title: "Share",
      reason: "consent",
      files: 3,
      bytes: 100,
      verdictArtifactId: "v",
    };
    await appendEvent(app, ctx, {
      type: "studio.ship.requested",
      stepId: "approve",
      payload: request,
    });
    await withTenant(app.db, session.userId, (tx) =>
      tx.insert(approvals).values({
        runId: ctx.runId,
        workspaceId: ctx.workspaceId,
        stepId: "approve",
        action: { kind: "studio-ship", ...request },
      }),
    );
    await appendEvent(app, ctx, {
      type: "studio.ship.decided",
      stepId: "approve",
      payload: {
        approvalId: "ship_forged",
        decision: "approved",
        decidedBy: { type: "guest", id: session.userId },
        specHash: hashes.specHash,
      },
    });
    const store = pgShipStore(app, session);
    const attempt = () =>
      store.publish({
        projectId: seeded.projectId,
        versionId: seeded.versionId,
        runId: ctx.runId,
        ...hashes,
        slug: "f".repeat(22),
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    expect(await attempt()).toEqual({ ok: false, refusal: "run_unknown" });
    expect(await store.listPublications(seeded.projectId)).toEqual([]);
  });

  async function lostWorker(
    deps: ApiDeps,
    session: GuestSession,
    projectId: string,
    versionId: string,
  ) {
    const created = await createStudioRun(
      app,
      session,
      {
        missionId: "studio-ship",
        input: { target: "share", projectId, versionId, expiresInDays: 7 },
      },
      deps,
    );
    if (!created.ok) throw new Error("expected a run");
    const ctx = created.run.ctx;
    const background = new AbortController();
    const real = createStudioShipApprovalWaiter({
      app,
      ctx,
      pollMs: 20,
      signal: background.signal,
    });
    const missionDeps = await deps.studio?.(app, ctx);
    if (missionDeps === undefined) throw new Error("expected mission deps");
    void executeRun({
      app,
      ctx,
      missionId: "studio-ship",
      input: created.run.input,
      runner: deps.runner().run,
      registry: createRunRegistry(),
      autoApprovePlan: true,
      studio: missionDeps,
      awaitStudioShipApproval: (request) => {
        void real(request).catch(() => undefined);
        return new Promise(() => undefined);
      },
    });
    await until(() => pendingStudioShipApproval(app, session.userId, ctx.runId));
    return {
      ctx,
      stop: () => {
        background.abort();
      },
    };
  }

  it("publishes exactly once when the decision arrives after a worker loss and a read resumes the run", async () => {
    const { session, cookie } = await browser();
    await connectGithub(app, session);
    const seeded = await seedShipProject(app, session, sampleSpec);
    const first = wired({ login: "octocat" });
    const { ctx, stop } = await lostWorker(first, session, seeded.projectId, seeded.versionId);
    const later = wired({
      login: "octocat",
      registry: true,
      now: () => new Date(Date.now() + 120_000),
    });
    const pending = await pendingStudioShipApproval(app, session.userId, ctx.runId);
    const decided = await handleShipDecision(
      call(`/api/studio/ship/${ctx.runId}/decision`, cookie, {
        body: { decision: "approved", specHash: pending?.action.specHash },
      }),
      ctx.runId,
      later,
      STUDIO_ON,
    );
    expect(decided.status).toBe(200);
    await Promise.all(later.tasks.splice(0).map((task) => task()));
    stop();
    expect(await publications(session, seeded.projectId)).toHaveLength(1);
    const rows = await withTenant(app.db, session.userId, (tx) =>
      tx.select().from(approvals).where(eq(approvals.runId, ctx.runId)),
    );
    expect(rows).toHaveLength(1);
    const events = await readAllEvents(app, session.userId, ctx.runId);
    expect(events.filter((event) => event.type === "studio.ship.requested")).toHaveLength(1);
    expect(events.filter((event) => event.type === "studio.shipped")).toHaveLength(1);
    expect((await getRunRecord(app, session.userId, ctx.runId))?.lastEventType).toBe(
      "run.completed",
    );
  });

  it("publishes nothing when the author rejects after a resume", async () => {
    const { session, cookie } = await browser();
    await connectGithub(app, session);
    const seeded = await seedShipProject(app, session, sampleSpec);
    const { ctx, stop } = await lostWorker(
      wired({ login: "octocat" }),
      session,
      seeded.projectId,
      seeded.versionId,
    );
    const later = wired({
      login: "octocat",
      registry: true,
      now: () => new Date(Date.now() + 120_000),
    });
    expect((await view(later, cookie, ctx.runId)).state).toBe("awaiting_approval");
    const resumed = Promise.all(later.tasks.splice(0).map((task) => task()));
    const pending = await pendingStudioShipApproval(app, session.userId, ctx.runId);
    const decided = await handleShipDecision(
      call(`/api/studio/ship/${ctx.runId}/decision`, cookie, {
        body: { decision: "rejected", specHash: pending?.action.specHash, reason: "Not ready" },
      }),
      ctx.runId,
      later,
      STUDIO_ON,
    );
    expect(decided.status).toBe(200);
    await resumed;
    stop();
    expect(await publications(session, seeded.projectId)).toEqual([]);
    expect((await view(later, cookie, ctx.runId)).state).toBe("rejected");
    const rows = await withTenant(app.db, session.userId, (tx) =>
      tx.select().from(approvals).where(eq(approvals.runId, ctx.runId)),
    );
    expect(rows).toHaveLength(1);
  });
});

describe("reports", () => {
  it("hashes the reporter per normalised address, caps reports a day, and needs the page's own origin", async () => {
    const fake = createFakeStudioDeps({ githubLogin: "octocat", guest: false });
    const seen: string[] = [];
    const reader = {
      ...fake.memory.reader,
      reportPublication: (input: { reporterHash: string }) => {
        seen.push(input.reporterHash);
        return Promise.resolve({ recorded: true, suspended: false });
      },
    };
    const parts: StudioShipParts = {
      store: () => fake.store,
      reader: () => reader,
      quotas: () => fake.quotas,
      compiler: () => createFakeCompiler(),
      checker: () => createFakeChecker(),
    };
    const slug = "A".repeat(22);
    const report = (forwarded: string, origin = STUDIO_TEST_ORIGIN) =>
      handleReportPublication(
        call(`/api/studio/publications/${slug}/report`, "", {
          body: { reason: "phishing" },
          headers: { "x-forwarded-for": forwarded, origin },
        }),
        slug,
        studioTestDeps(app),
        STUDIO_ON,
        parts,
      );
    expect((await report("2001:db8:1:2::1")).status).toBe(202);
    expect((await report("2001:db8:1:2:ffff::9")).status).toBe(202);
    expect(seen[0]).toBe(seen[1]);
    expect((await report("198.51.100.7", "https://evil.example")).status).toBe(403);
    for (let index = 0; index < 3; index += 1) await report("2001:db8:1:2::3");
    expect((await report("2001:db8:1:2::4")).status).toBe(429);
  });
});
