import { claimBuildSource, listBuildSources, withTenant } from "@delegate/db";
import { BUILD_BATCH_COPY, type RunEvent } from "@delegate/runtime";
import { runMission } from "@delegate/runtime/server";
import {
  CodeTemplateIdSchema,
  SANDBOX_CPU,
  briefFromOpportunity,
  pickTemplate,
  type CodeVersion,
  type StudioCodeMissionDeps,
} from "@delegate/studio";
import { createFakeStudioCodeDeps } from "@delegate/studio/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { simulatedAudit } from "../fake-audit";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { appendEvent, createRunRecord, getRunRecord, readAllEvents } from "../runs";
import { resolveGuest, SESSION_COOKIE, signSession, type GuestSession } from "../session";
import {
  BUILD_FROM_COPY,
  buildBatchMissionDeps,
  handleBuild,
  handleBuildAll,
  handleBuildStatus,
} from "./build-from-api";
import { BuildStatusResponseSchema } from "@/lib/runs/build-review";
import { codeProjectStore, codeTemplates } from "./code-store";
import {
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  STUDIO_TEST_SECRET,
  studioTestDeps,
  studioTestRequest,
} from "./testing";

const ENV = { ...STUDIO_ON, DELEGATE_BUILD_FROM_SUGGESTIONS: "1" };

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

interface Wired {
  deps: ApiDeps & { tasks: (() => Promise<void>)[] };
  runs: MissionRunArgs[];
}

function wire(options: { tier?: "guest" | "connected"; quotaSpent?: boolean } = {}): Wired {
  const runs: MissionRunArgs[] = [];
  const runner: MissionRunner = (args) => {
    runs.push(args);
    return Promise.resolve({ status: "completed" });
  };
  const fake = createFakeStudioCodeDeps({ guest: options.tier !== "connected" });
  const studioCode = (
    database: AppDatabase,
    ctx: { userId: string; workspaceId: string },
  ): Promise<StudioCodeMissionDeps> =>
    Promise.resolve({
      ...fake,
      ...(options.quotaSpent === true
        ? {
            meter: {
              ...fake.meter,
              usage: () =>
                Promise.resolve({
                  tier: fake.tier,
                  usedMs: SANDBOX_CPU.guestDailyMs,
                  limitMs: SANDBOX_CPU.guestDailyMs,
                  studioUsedMs: 0,
                  studioLimitMs: SANDBOX_CPU.studioMonthlyMs,
                  resetsAt: "2026-11-29T00:00:00.000Z",
                }),
            },
          }
        : {}),
      templates: codeTemplates(),
      newId: () => crypto.randomUUID(),
      store: codeProjectStore(database, ctx),
      workspaceId: ctx.workspaceId,
      subject: ctx.userId,
    });
  return { deps: studioTestDeps(app, runner, { studioCode }), runs };
}

async function guest(): Promise<{ session: GuestSession; cookie: string }> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  return { session, cookie: `${SESSION_COOKIE}=${signSession(session, STUDIO_TEST_SECRET)}` };
}

const audit = simulatedAudit("https://acme.example", 6);

async function commitTemplateVersion(
  session: GuestSession,
  build: { runId: string; projectId: string; templateId: string },
  status: "verified" | "partial",
): Promise<{ version: CodeVersion; parentVersionId: string }> {
  const store = codeProjectStore(app, session);
  const project = await store.getProject(build.projectId);
  const templates = codeTemplates();
  const template = templates.get(CodeTemplateIdSchema.parse(build.templateId));
  const parentVersionId = project?.headVersionId ?? null;
  if (parentVersionId === null || template === null) throw new Error("no scaffold");
  const committed = await store.commitVersion({
    id: crypto.randomUUID(),
    projectId: build.projectId,
    parentVersionId,
    runId: build.runId,
    templateId: template.id,
    templateVersion: template.version,
    files: templates.files(template.id).map((file) => ({ ...file, source: "template" as const })),
    status,
    buildHash: null,
  });
  if (!committed.ok) throw new Error("not committed");
  return { version: committed.value, parentVersionId };
}

async function projectStatus(session: GuestSession, projectId: string): Promise<string | null> {
  const result = await withTenant(app.db, session.userId, (tx) =>
    tx.execute(sql`select status from studio_code_projects where id = ${projectId}`),
  );
  return (
    z.object({ rows: z.array(z.object({ status: z.string() })) }).parse(result).rows[0]?.status ??
    null
  );
}

async function auditRun(
  session: GuestSession,
  finished = true,
  content: unknown = audit,
): Promise<string> {
  const { runId } = await createRunRecord(app, session, {
    missionId: "automation-audit",
    input: { url: "https://acme.example" },
    execution: "live",
  });
  const ctx = { runId, workspaceId: session.workspaceId, userId: session.userId };
  await appendEvent(app, ctx, {
    type: "artifact.created",
    payload: {
      artifactId: "a1",
      kind: "automation-audit",
      title: "Audit",
      version: 1,
      content,
    },
  });
  if (finished)
    await appendEvent(app, ctx, { type: "run.completed", payload: { summary: "Done." } });
  return runId;
}

const STEP = {
  role: "researcher" as const,
  inputs: [],
  capabilities: ["web.fetch"],
  acceptance: ["A page that takes bookings"],
  budgetShare: 0.5,
};

async function goalRun(session: GuestSession, approved = true): Promise<string> {
  const { runId } = await createRunRecord(app, session, {
    missionId: "custom-goal",
    input: { goal: "Build a booking page for walk-ins" },
    execution: "live",
  });
  const ctx = { runId, workspaceId: session.workspaceId, userId: session.userId };
  const steps = [
    { ...STEP, id: "s1", objective: "Build a booking page for walk-in customers" },
    { ...STEP, id: "s2", objective: "Research what competitors charge" },
  ];
  await appendEvent(app, ctx, {
    type: "plan.proposed",
    payload: { version: 1, steps, source: "default" },
  });
  if (!approved) return runId;
  await appendEvent(app, ctx, {
    type: "plan.approved",
    payload: { version: 1, approvedBy: { type: "system", id: "auto-approve" } },
  });
  await appendEvent(app, ctx, { type: "run.completed", payload: { summary: "Done." } });
  return runId;
}

const post = (path: string, body: unknown, cookie: string, origin = STUDIO_TEST_ORIGIN) =>
  studioTestRequest(path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin },
    body: JSON.stringify(body),
  });

const opportunity = (index: number) => {
  const found = audit.opportunities[index];
  if (found === undefined) throw new Error("no opportunity");
  return found;
};

async function build(wired: Wired, runId: string, body: unknown, cookie: string) {
  return handleBuild(post(`/api/runs/${runId}/build`, body, cookie), runId, wired.deps, ENV);
}

describe("POST /api/runs/:id/build", () => {
  it("answers 404 when the Studio kill switch turns building from suggestions off", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const response = await handleBuild(
      post(
        `/api/runs/${runId}/build`,
        { kind: "opportunity", opportunityId: opportunity(0).id },
        cookie,
      ),
      runId,
      wired.deps,
      { ...STUDIO_ON, DELEGATE_STUDIO: "0" },
    );
    expect(response.status).toBe(404);
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("builds one opportunity as a studio-code run", async () => {
    const wired = wire({ tier: "connected" });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const chosen = opportunity(0);
    const response = await build(
      wired,
      runId,
      { kind: "opportunity", opportunityId: chosen.id },
      cookie,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      runId: string;
      projectId: string;
      templateId: string;
      reused: boolean;
    };
    const expected = pickTemplate(briefFromOpportunity(runId, chosen), [
      "vite-react",
      "next-app",
      "next-fullstack",
    ]);
    expect(body).toMatchObject({ templateId: expected.templateId, reused: false });
    expect(wired.deps.tasks).toHaveLength(1);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    expect(wired.runs[0]).toMatchObject({ runId: body.runId, missionId: "studio-code" });
    const input = wired.runs[0]?.input as { brief: string; projectId: string; templateId: string };
    expect(input.brief).toContain(`Suggestion title (data): ${chosen.title}`);
    expect(input).toMatchObject({ projectId: body.projectId, templateId: expected.templateId });
  });

  it("second build of the same item returns the first run", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const body = { kind: "opportunity", opportunityId: opportunity(1).id };
    const first = (await (await build(wired, runId, body, cookie)).json()) as { runId: string };
    const second = await build(wired, runId, body, cookie);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ runId: first.runId, reused: true });
    expect(wired.deps.tasks).toHaveLength(1);
  });

  it("builds again after the first build failed, from a single Build and from a batch", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const body = { kind: "opportunity", opportunityId: opportunity(3).id };
    const first = (await (await build(wired, runId, body, cookie)).json()) as {
      runId: string;
      projectId: string;
    };
    const fail = (childRunId: string) =>
      appendEvent(
        app,
        { runId: childRunId, workspaceId: session.workspaceId, userId: session.userId },
        { type: "run.failed", payload: { error: { code: "code_build_failed", message: "No." } } },
      );
    await fail(first.runId);
    const again = await build(wired, runId, body, cookie);
    expect(again.status).toBe(200);
    const second = (await again.json()) as { runId: string; reused: boolean };
    expect(second.reused).toBe(false);
    expect(second.runId).not.toBe(first.runId);
    expect(wired.deps.tasks).toHaveLength(2);
    expect(await projectStatus(session, first.projectId)).toBe("archived");
    const listed = BuildStatusResponseSchema.parse(
      await (await status(wired, runId, cookie)).json(),
    );
    expect(listed.builds).toContainEqual(
      expect.objectContaining({ key: `opportunity-${opportunity(3).id}`, runId: second.runId }),
    );

    await fail(second.runId);
    const { runId: batchRunId } = await createRunRecord(app, session, {
      missionId: "build-batch",
      input: {},
      execution: "live",
    });
    const deps = buildBatchMissionDeps(
      app,
      { runId: batchRunId, workspaceId: session.workspaceId, userId: session.userId },
      wired.deps,
      ENV,
    );
    const third = await deps.startBuild(
      {
        key: `opportunity-${opportunity(3).id}`,
        source: { kind: "opportunity", runId, opportunityId: opportunity(3).id },
      },
      1,
    );
    if (!("childRunId" in third)) throw new Error("the build did not start again");
    expect([first.runId, second.runId]).not.toContain(third.childRunId);
  });

  it("keeps a failed build that still holds a usable version", async () => {
    const wired = wire({ tier: "connected" });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const body = { kind: "opportunity", opportunityId: opportunity(5).id };
    const first = (await (await build(wired, runId, body, cookie)).json()) as {
      runId: string;
      projectId: string;
      templateId: string;
    };
    const committed = await commitTemplateVersion(session, first, "partial");
    const child = { runId: first.runId, workspaceId: session.workspaceId, userId: session.userId };
    const files = committed.version.files.length;
    await appendEvent(app, child, {
      type: "studio.code.version.committed",
      payload: {
        projectId: first.projectId,
        versionId: committed.version.id,
        number: committed.version.number,
        parentVersionId: committed.parentVersionId,
        templateId: committed.version.templateId,
        templateVersion: committed.version.templateVersion,
        sourceHash: committed.version.sourceHash,
        status: "partial",
        buildHash: null,
        files: { total: files, template: files, model: 0, default: 0, user: 0 },
      },
    });
    await appendEvent(app, child, {
      type: "run.failed",
      payload: { error: { code: "worker_lost", message: "Lost." } },
    });
    const again = await build(wired, runId, body, cookie);
    expect(await again.json()).toMatchObject({ runId: first.runId, reused: true });
    expect(await projectStatus(session, first.projectId)).toBe("active");
    const listed = BuildStatusResponseSchema.parse(
      await (await status(wired, runId, cookie)).json(),
    );
    expect(listed.builds).toContainEqual(
      expect.objectContaining({ runId: first.runId, state: "partial" }),
    );
  });

  it("never retires a project that holds a usable version, and puts its claim back", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const body = { kind: "opportunity", opportunityId: opportunity(1).id };
    const first = (await (await build(wired, runId, body, cookie)).json()) as {
      runId: string;
      projectId: string;
      templateId: string;
    };
    await commitTemplateVersion(session, first, "verified");
    await appendEvent(
      app,
      { runId: first.runId, workspaceId: session.workspaceId, userId: session.userId },
      { type: "run.failed", payload: { error: { code: "code_build_failed", message: "No." } } },
    );
    const refused = await build(wired, runId, body, cookie);
    expect(refused.status).toBe(409);
    expect(await projectStatus(session, first.projectId)).toBe("active");
    expect(await listBuildSources(app.db, session.userId, runId)).toEqual([
      expect.objectContaining({ runId: first.runId, projectId: first.projectId }),
    ]);
  });

  it("puts the failed build back when the new build cannot start", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const body = { kind: "opportunity", opportunityId: opportunity(2).id };
    const first = (await (await build(wired, runId, body, cookie)).json()) as { runId: string };
    await appendEvent(
      app,
      { runId: first.runId, workspaceId: session.workspaceId, userId: session.userId },
      { type: "run.failed", payload: { error: { code: "code_build_failed", message: "No." } } },
    );
    const spent = wire({ quotaSpent: true });
    const queued = await build(spent, runId, body, cookie);
    expect(queued.status).toBe(202);
    expect(await listBuildSources(app.db, session.userId, runId)).toEqual([
      expect.objectContaining({ runId: first.runId }),
    ]);
  });

  it("keeps a fresh claim whose run is not recorded yet, and replaces it once it is stale", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const key = `opportunity-${opportunity(4).id}`;
    const pending = crypto.randomUUID();
    await claimBuildSource(app.db, session.userId, {
      workspaceId: session.workspaceId,
      sourceRunId: runId,
      sourceKey: key,
      runId: pending,
      projectId: crypto.randomUUID(),
      templateId: "vite-react",
    });
    const body = { kind: "opportunity", opportunityId: opportunity(4).id };
    expect(await (await build(wired, runId, body, cookie)).json()).toMatchObject({
      runId: pending,
      reused: true,
    });
    const later: Wired = {
      ...wired,
      deps: { ...wired.deps, now: () => new Date(Date.now() + 3_600_000) },
    };
    const rebuilt = (await (await build(later, runId, body, cookie)).json()) as {
      runId: string;
      reused: boolean;
    };
    expect(rebuilt.reused).toBe(false);
    expect(rebuilt.runId).not.toBe(pending);
  });

  it("refuses a run from another workspace with 404", async () => {
    const wired = wire();
    const owner = await guest();
    const stranger = await guest();
    const runId = await auditRun(owner.session);
    const response = await build(
      wired,
      runId,
      { kind: "opportunity", opportunityId: opportunity(0).id },
      stranger.cookie,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { message: BUILD_FROM_COPY.notFound } });
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("refuses cross-origin POST with 403", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const response = await handleBuild(
      post(
        `/api/runs/${runId}/build`,
        { kind: "opportunity", opportunityId: opportunity(0).id },
        cookie,
        "https://attacker.example",
      ),
      runId,
      wired.deps,
      ENV,
    );
    expect(response.status).toBe(403);
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("refuses a run that has not finished and an item the run does not have", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const unfinished = await auditRun(session, false);
    const pending = await build(
      wired,
      unfinished,
      { kind: "opportunity", opportunityId: opportunity(0).id },
      cookie,
    );
    expect(pending.status).toBe(409);
    const finished = await auditRun(session);
    const missing = await build(
      wired,
      finished,
      { kind: "opportunity", opportunityId: "nope" },
      cookie,
    );
    expect(missing.status).toBe(404);
    const invalid = await build(
      wired,
      finished,
      { kind: "opportunity", brief: "add stripe" },
      cookie,
    );
    expect(invalid.status).toBe(400);
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("queues instead of failing when the build quota is spent", async () => {
    const wired = wire({ quotaSpent: true });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const response = await build(
      wired,
      runId,
      { kind: "opportunity", opportunityId: opportunity(0).id },
      cookie,
    );
    expect(response.status).toBe(202);
    const body = (await response.json()) as {
      queued: boolean;
      position: number;
      batchRunId: string;
      message: string;
    };
    expect(body).toMatchObject({ queued: true, position: 1, message: BUILD_BATCH_COPY.waiting(1) });
    expect(JSON.stringify(body)).not.toMatch(/guest|github/i);
    expect(await listBuildSources(app.db, session.userId, runId)).toEqual([]);
    expect((await getRunRecord(app, session.userId, body.batchRunId))?.mission).toBe("build-batch");
    await Promise.all(wired.deps.tasks.map((task) => task()));
    expect(wired.runs.map((run) => run.missionId)).toEqual(["build-batch"]);
  });

  it("builds a buildable plan step and refuses a research step", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await goalRun(session);
    const ok = await build(wired, runId, { kind: "plan-step", stepId: "s1" }, cookie);
    expect(ok.status).toBe(200);
    const research = await build(wired, runId, { kind: "plan-step", stepId: "s2" }, cookie);
    expect(research.status).toBe(404);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    const input = wired.runs[0]?.input as { brief: string };
    expect(input.brief).toContain(
      "Step objective (data): Build a booking page for walk-in customers",
    );
  });
});

async function autopilotRun(session: GuestSession, goal: string): Promise<string> {
  const { runId } = await createRunRecord(app, session, {
    missionId: "autopilot",
    input: { goal },
    execution: "live",
  });
  const ctx = { runId, workspaceId: session.workspaceId, userId: session.userId };
  const children = [
    { nodeId: "brief", missionId: "custom-goal" as const, label: "Goal brief" },
    { nodeId: "studio", missionId: "studio" as const, label: "Studio build" },
  ];
  for (const [index, child] of children.entries()) {
    const childRunId = crypto.randomUUID();
    await appendEvent(app, ctx, {
      type: "child.started",
      payload: {
        ...child,
        childRunId,
        input: { goal },
        approvals: { plan: "human", sideEffects: "none" },
      },
    });
    if (index === 0)
      await appendEvent(app, ctx, {
        type: "child.completed",
        payload: {
          childRunId,
          nodeId: child.nodeId,
          missionId: child.missionId,
          outcome: {
            status: "completed",
            summary: "Brief written.",
            deliverable: null,
            metrics: [],
            links: [],
            needsHuman: [],
          },
          tokens: 0,
        },
      });
  }
  return runId;
}

describe("building Autopilot's product step", () => {
  it("builds the Studio step of a product track from the goal, and nothing else", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const goal = "A booking page for a walk-in barber";
    const runId = await autopilotRun(session, goal);
    const response = await build(wired, runId, { kind: "plan-step", stepId: "studio" }, cookie);
    expect(response.status).toBe(200);
    const brief = await build(wired, runId, { kind: "plan-step", stepId: "brief" }, cookie);
    expect(brief.status).toBe(404);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    const input = wired.runs[0]?.input as { brief: string };
    expect(input.brief).toContain(`Step objective (data): ${goal}`);
  });
});

describe("building a plan step beside Approve plan", () => {
  it("builds a buildable step while the plan still waits for approval", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await goalRun(session, false);
    const response = await build(wired, runId, { kind: "plan-step", stepId: "s1" }, cookie);
    expect(response.status).toBe(200);
    const all = await handleBuildAll(
      post(`/api/runs/${runId}/build-all`, {}, cookie),
      runId,
      wired.deps,
      ENV,
    );
    expect(await all.json()).toMatchObject({ items: 1 });
  });
});

const status = (wired: Wired, runId: string, cookie: string) =>
  handleBuildStatus(
    studioTestRequest(`/api/runs/${runId}/build`, { method: "GET", headers: { cookie } }),
    runId,
    wired.deps,
    ENV,
  );

describe("GET /api/runs/:id/build", () => {
  it("answers 404 when the kill switch turns building from suggestions off, and for another workspace's run", async () => {
    const wired = wire();
    const owner = await guest();
    const stranger = await guest();
    const runId = await auditRun(owner.session);
    const off = await handleBuildStatus(
      studioTestRequest(`/api/runs/${runId}/build`, {
        method: "GET",
        headers: { cookie: owner.cookie },
      }),
      runId,
      wired.deps,
      { ...STUDIO_ON, DELEGATE_STUDIO: "0" },
    );
    expect(off.status).toBe(404);
    expect((await status(wired, runId, stranger.cookie)).status).toBe(404);
  });

  it("lists every build of a run with its child run", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const built = (await (
      await build(wired, runId, { kind: "opportunity", opportunityId: opportunity(0).id }, cookie)
    ).json()) as { runId: string; projectId: string };
    const response = await status(wired, runId, cookie);
    expect(response.status).toBe(200);
    const body = BuildStatusResponseSchema.parse(await response.json());
    expect(body.builds).toEqual([
      {
        key: `opportunity-${opportunity(0).id}`,
        state: "building",
        runId: built.runId,
        projectId: built.projectId,
      },
    ]);
    expect(body.batchRunId).toBeNull();
  });

  it("queues instead of failing when the guest run quota is spent", async () => {
    const six = simulatedAudit("https://acme.example", 6);
    const last = six.opportunities.at(-1);
    if (last === undefined) throw new Error("no opportunity");
    const extra = [0, 1].map((index) => ({
      ...last,
      id: `extra-${String(index)}`,
      title: `${last.title} (site ${String(index + 2)})`,
    }));
    const eight = { ...six, opportunities: [...six.opportunities, ...extra] };
    const wired = wire({ quotaSpent: true });
    const { session, cookie } = await guest();
    const runId = await auditRun(session, true, eight);
    const started = (await (
      await handleBuildAll(post(`/api/runs/${runId}/build-all`, {}, cookie), runId, wired.deps, ENV)
    ).json()) as { batchRunId: string; items: number };
    expect(started.items).toBe(8);
    const record = await getRunRecord(app, session.userId, started.batchRunId);
    if (record === null) throw new Error("no batch run");
    const ctx = { runId: record.id, workspaceId: session.workspaceId, userId: session.userId };
    const log: RunEvent[] = await readAllEvents(app, session.userId, record.id);
    const result = await runMission({
      runId: record.id,
      missionId: "build-batch",
      input: record.input,
      context: { audience: "public-demo", classification: "public" },
      env: {},
      emit: async (event) => {
        log.push(
          await appendEvent(app, ctx, {
            type: event.type,
            payload: event.payload,
            ...(event.stepId === undefined ? {} : { stepId: event.stepId }),
            ...(event.agentId === undefined ? {} : { agentId: event.agentId }),
          }),
        );
      },
      workspaceId: session.workspaceId,
      buildBatch: buildBatchMissionDeps(app, ctx, wired.deps, ENV),
    });
    expect(result.status).toBe("yielded");
    expect(log.some((event) => event.type === "run.failed")).toBe(false);
    const body = BuildStatusResponseSchema.parse(await (await status(wired, runId, cookie)).json());
    expect(body.batchRunId).toBe(started.batchRunId);
    expect(body.builds.map((row) => [row.state, row.position])).toEqual(
      Array.from({ length: 8 }, (_, index) => ["queued", index + 1]),
    );
    expect(JSON.stringify(body)).not.toMatch(/guest|github/i);
  });
});

const SHIPPED = { NODE_ENV: "production" };

async function runBatchOnce(
  wired: Wired,
  session: GuestSession,
  batchRunId: string,
  env: Record<string, string>,
): Promise<{ status: string; log: RunEvent[] }> {
  const record = await getRunRecord(app, session.userId, batchRunId);
  if (record === null) throw new Error("no batch run");
  const ctx = { runId: record.id, workspaceId: session.workspaceId, userId: session.userId };
  const log: RunEvent[] = await readAllEvents(app, session.userId, record.id);
  const result = await runMission({
    runId: record.id,
    missionId: "build-batch",
    input: record.input,
    context: { audience: "public-demo", classification: "public" },
    env: {},
    emit: async (event) => {
      log.push(
        await appendEvent(app, ctx, {
          type: event.type,
          payload: event.payload,
          ...(event.stepId === undefined ? {} : { stepId: event.stepId }),
          ...(event.agentId === undefined ? {} : { agentId: event.agentId }),
        }),
      );
    },
    workspaceId: session.workspaceId,
    buildBatch: buildBatchMissionDeps(app, ctx, wired.deps, env),
  });
  return { status: result.status, log };
}

describe("building with the flags this deployment ships", () => {
  it("builds one suggestion for a visitor with no opt-in switch", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const response = await handleBuild(
      post(
        `/api/runs/${runId}/build`,
        { kind: "opportunity", opportunityId: opportunity(0).id },
        cookie,
      ),
      runId,
      wired.deps,
      SHIPPED,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reused: false });
    expect(wired.deps.tasks).toHaveLength(1);
  });

  it("builds a suggestion that asks for sign-in on the full-stack template now that it ships", async () => {
    const wired = wire({ tier: "connected" });
    const { session, cookie } = await guest();
    const signIn = {
      ...opportunity(0),
      automation: "Let customers sign in to their accounts and see their bookings",
    };
    const runId = await auditRun(session, true, { ...audit, opportunities: [signIn] });
    const response = await handleBuild(
      post(`/api/runs/${runId}/build`, { kind: "opportunity", opportunityId: signIn.id }, cookie),
      runId,
      wired.deps,
      SHIPPED,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ templateId: "next-fullstack" });
  });

  it("queues every item of a visitor's Build all when the build quota is spent", async () => {
    const wired = wire({ quotaSpent: true });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const started = (await (
      await handleBuildAll(
        post(`/api/runs/${runId}/build-all`, {}, cookie),
        runId,
        wired.deps,
        SHIPPED,
      )
    ).json()) as { batchRunId: string; items: number };
    expect(started.items).toBe(6);
    const { status: outcome, log } = await runBatchOnce(
      wired,
      session,
      started.batchRunId,
      SHIPPED,
    );
    expect(outcome).toBe("yielded");
    expect(log.some((event) => event.type === "build.item.settled")).toBe(false);
    const body = BuildStatusResponseSchema.parse(
      await (
        await handleBuildStatus(
          studioTestRequest(`/api/runs/${runId}/build`, { method: "GET", headers: { cookie } }),
          runId,
          wired.deps,
          SHIPPED,
        )
      ).json(),
    );
    expect(body.builds.map((row) => [row.state, row.position])).toEqual(
      Array.from({ length: 6 }, (_, index) => ["queued", index + 1]),
    );
  });
});

describe("a batch that waits for a build slot", () => {
  const AFTER_RESET = Math.max(Date.parse("2026-11-29T00:00:00.000Z"), Date.now()) + 3_600_000;
  const statusAt = (wired: Wired, runId: string, cookie: string, at: number) =>
    handleBuildStatus(
      studioTestRequest(`/api/runs/${runId}/build`, { method: "GET", headers: { cookie } }),
      runId,
      { ...wired.deps, now: () => new Date(at) },
      ENV,
    );

  it("is not run again by status polls while nothing in it is due", async () => {
    const wired = wire({ quotaSpent: true });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const started = (await (
      await handleBuildAll(post(`/api/runs/${runId}/build-all`, {}, cookie), runId, wired.deps, ENV)
    ).json()) as { batchRunId: string };
    expect((await runBatchOnce(wired, session, started.batchRunId, ENV)).status).toBe("yielded");
    const scheduled = wired.deps.tasks.length;
    const logged = (await readAllEvents(app, session.userId, started.batchRunId)).length;
    const now = Date.now();
    for (const at of [now, now + 10_000]) {
      const body = BuildStatusResponseSchema.parse(
        await (await statusAt(wired, runId, cookie, at)).json(),
      );
      expect(body.builds.every((row) => row.state === "queued")).toBe(true);
    }
    expect(wired.deps.tasks).toHaveLength(scheduled);
    expect(await readAllEvents(app, session.userId, started.batchRunId)).toHaveLength(logged);
    await statusAt(wired, runId, cookie, AFTER_RESET);
    expect(wired.deps.tasks).toHaveLength(scheduled + 1);
  });

  it("lists and continues every open batch of a run, not only the latest", async () => {
    const wired = wire({ quotaSpent: true });
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const single = (await (
      await build(wired, runId, { kind: "opportunity", opportunityId: opportunity(0).id }, cookie)
    ).json()) as { batchRunId: string };
    const keys = [1, 2].map((index) => `opportunity-${opportunity(index).id}`);
    const all = (await (
      await handleBuildAll(
        post(`/api/runs/${runId}/build-all`, { keys }, cookie),
        runId,
        wired.deps,
        ENV,
      )
    ).json()) as { batchRunId: string };
    for (const batchRunId of [single.batchRunId, all.batchRunId])
      expect((await runBatchOnce(wired, session, batchRunId, ENV)).status).toBe("yielded");
    const body = BuildStatusResponseSchema.parse(
      await (await statusAt(wired, runId, cookie, Date.now())).json(),
    );
    expect(body.builds.map((row) => [row.key, row.state]).sort()).toEqual(
      [`opportunity-${opportunity(0).id}`, ...keys].map((key) => [key, "queued"]).sort(),
    );
    const scheduled = wired.deps.tasks.length;
    await statusAt(wired, runId, cookie, AFTER_RESET);
    expect(wired.deps.tasks).toHaveLength(scheduled + 2);
  });
});

describe("POST /api/runs/:id/build-all", () => {
  it("build-all starts one build-batch run with every opportunity", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const response = await handleBuildAll(
      post(`/api/runs/${runId}/build-all`, {}, cookie),
      runId,
      wired.deps,
      ENV,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { batchRunId: string; items: number };
    expect(body.items).toBe(6);
    expect(wired.deps.tasks).toHaveLength(1);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    expect(wired.runs).toHaveLength(1);
    const run = wired.runs[0];
    expect(run).toMatchObject({ runId: body.batchRunId, missionId: "build-batch" });
    const input = run?.input as { sourceRunId: string; items: { key: string }[] };
    expect(input.sourceRunId).toBe(runId);
    expect(input.items.map((entry) => entry.key)).toEqual(
      audit.opportunities.map((entry) => `opportunity-${entry.id}`),
    );
    expect(run?.buildBatch).toBeDefined();
  });

  it("builds only the chosen keys and refuses a key the run does not have", async () => {
    const wired = wire();
    const { session, cookie } = await guest();
    const runId = await auditRun(session);
    const keys = [`opportunity-${opportunity(2).id}`];
    const chosen = await handleBuildAll(
      post(`/api/runs/${runId}/build-all`, { keys }, cookie),
      runId,
      wired.deps,
      ENV,
    );
    expect(await chosen.json()).toMatchObject({ items: 1 });
    const unknown = await handleBuildAll(
      post(`/api/runs/${runId}/build-all`, { keys: ["opportunity-nope"] }, cookie),
      runId,
      wired.deps,
      ENV,
    );
    expect(unknown.status).toBe(404);
  });
});

describe("build-batch dependencies", () => {
  it("starts each item once, reuses the first build, and reads the child's outcome", async () => {
    const wired = wire();
    const { session } = await guest();
    const runId = await auditRun(session);
    const { runId: batchRunId } = await createRunRecord(app, session, {
      missionId: "build-batch",
      input: {},
      execution: "live",
    });
    const deps = buildBatchMissionDeps(
      app,
      { runId: batchRunId, workspaceId: session.workspaceId, userId: session.userId },
      wired.deps,
      ENV,
    );
    const entry = {
      key: `opportunity-${opportunity(0).id}`,
      source: { kind: "opportunity" as const, runId, opportunityId: opportunity(0).id },
    };
    const first = await deps.startBuild(entry, 1);
    if (!("childRunId" in first)) throw new Error("the build did not start");
    const again = await deps.startBuild(entry, 1);
    expect(again).toEqual(first);
    expect(await deps.childStatus(first.childRunId)).toBe("running");
    await appendEvent(
      app,
      { runId: first.childRunId, workspaceId: session.workspaceId, userId: session.userId },
      { type: "run.failed", payload: { error: { code: "code_build_failed", message: "No." } } },
    );
    expect(await deps.childStatus(first.childRunId)).toBe("failed");
    const gone = await deps.startBuild(
      { ...entry, key: "opportunity-gone", source: { ...entry.source, opportunityId: "gone" } },
      2,
    );
    expect(gone).toEqual({ failed: { code: "source_gone", message: BUILD_FROM_COPY.noItem } });
  });

  it("waits with the meter's reset time when the quota is spent", async () => {
    const wired = wire({ quotaSpent: true });
    const { session } = await guest();
    const runId = await auditRun(session);
    const { runId: batchRunId } = await createRunRecord(app, session, {
      missionId: "build-batch",
      input: {},
      execution: "live",
    });
    const deps = buildBatchMissionDeps(
      app,
      { runId: batchRunId, workspaceId: session.workspaceId, userId: session.userId },
      wired.deps,
      ENV,
    );
    const result = await deps.startBuild(
      {
        key: `opportunity-${opportunity(0).id}`,
        source: { kind: "opportunity", runId, opportunityId: opportunity(0).id },
      },
      1,
    );
    expect(result).toEqual({ refused: { code: "quota", retryAt: "2026-11-29T00:00:00.000Z" } });
  });
});
