import { randomUUID } from "node:crypto";

import { runEvents, runs, studioProjects, studioPublications, studioVersions } from "@delegate/db";
import {
  countYields,
  isYieldMarker,
  type RunEvent,
  sliceExpired,
  yieldMarkerDraft,
} from "@delegate/runtime";
import {
  type ContinuationDriver,
  type ContinuationRequest,
  fillCounts,
  STUDIO_BUDGETS,
  STUDIO_QUOTAS,
  type SliceDecision,
  sliceDecision,
  type StudioInput,
} from "@delegate/studio";
import { publicationSlug, specHash } from "@delegate/studio/node";
import { createFakeStudioDeps, sampleSpec } from "@delegate/studio/testing";
import type { RunLease } from "@delegate/runtime/server";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { resumeNotices } from "@/lib/runs/resume";

const queue = vi.hoisted(() => ({ deliveries: [] as unknown[] }));

vi.mock("@vercel/queue", () => ({
  send: () => Promise.resolve({ messageId: null }),
  handleCallback:
    (handler: (payload: unknown, metadata: { deliveryCount: number }) => Promise<void>) =>
    async (request: Request) => {
      const payload: unknown = await request.json();
      queue.deliveries.push(payload);
      await handler(payload, { deliveryCount: 1 });
      return Response.json({ status: "success" });
    },
}));

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { reviveOrSweep } from "../durable";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { getRunRecord, readAllEvents } from "../runs";
import { timerDriver } from "./continuation";
import {
  continueStudioRun,
  handleContinue,
  handleQueueDelivery,
  handleSweep,
  SWEEP_STALLED_LIMIT,
} from "./continuation-api";
import { studioSession, type StudioSession } from "./http";
import { createStudioRun, startStudioRun } from "./start-run";
import {
  STUDIO_OFF,
  STUDIO_ON,
  type StudioTestDeps,
  studioTestDeps,
  studioTestRequest,
} from "./testing";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NO_ENV = {};

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

async function asOwner<T>(fn: () => Promise<T>): Promise<T> {
  await app.db.execute(sql`set session authorization postgres`);
  try {
    return await fn();
  } finally {
    await app.db.execute(sql`set session authorization delegate_app_login`);
  }
}

async function backdateRun(runId: string, ms: number): Promise<void> {
  await asOwner(async () => {
    await app.db.execute(sql`set session_replication_role = replica`);
    try {
      await app.db
        .update(runs)
        .set({ createdAt: new Date(Date.now() - ms) })
        .where(eq(runs.id, runId));
    } finally {
      await app.db.execute(sql`set session_replication_role = origin`);
    }
  });
}

async function clearQuotas(): Promise<void> {
  await asOwner(() => app.db.execute(sql`delete from studio_usage`));
}

async function session(): Promise<StudioSession> {
  const studio = await studioSession(
    studioTestRequest("/api/studio/projects", { method: "POST" }),
    studioTestDeps(app),
    { write: true },
  );
  if (studio instanceof Response) throw new Error("expected a session");
  return studio;
}

const input: StudioInput = {
  mode: "create",
  projectId: "11111111-1111-4111-8111-111111111111",
  scaffoldVersionId: "22222222-2222-4222-8222-222222222222",
  brief: "A booking page for a dog groomer",
};

function unitId(index: number): string {
  return `u_${index.toString(16).padStart(24, "0")}`;
}

function settledUnits(events: readonly RunEvent[]): { unitId: string; source: string }[] {
  return events.flatMap((event) =>
    event.type === "studio.unit.settled"
      ? [{ unitId: event.payload.unitId, source: event.payload.source }]
      : [],
  );
}

interface WakeUp {
  runId: string;
  decision: SliceDecision;
  yields: number;
  settled: number;
  resumeFrom: number;
}

interface SlicingOptions {
  units: number;
  unitMs: number;
  sliceMs: number;
  wakes: WakeUp[];
  clockOffsetMs?: () => number;
}

function slicingMission(options: SlicingOptions): MissionRunner {
  return async (args: MissionRunArgs) => {
    const prior = args.resumeFrom ?? [];
    const settled = new Set(settledUnits(prior).map((unit) => unit.unitId));
    const yields = countYields(prior);
    const last = prior.at(-1);
    const now = Date.now() + (options.clockOffsetMs?.() ?? 0);
    const decision =
      last === undefined
        ? "continue"
        : sliceDecision({ yields, idleMs: now - Date.parse(last.at) });
    options.wakes.push({
      runId: args.runId,
      decision,
      yields,
      settled: settled.size,
      resumeFrom: prior.length,
    });
    const remaining = Array.from({ length: options.units }, (_, index) => unitId(index)).filter(
      (id) => !settled.has(id),
    );
    const settle = (id: string, source: "model" | "default") =>
      args.emit({
        type: "studio.unit.settled",
        payload: {
          unitId: id,
          step: "fill",
          kind: "fill",
          source,
          attempts: source === "model" ? 1 : 0,
          modelsTried: source === "model" ? 1 : 0,
          failures: [],
          ops: [],
        },
      });
    if (decision === "final") {
      for (const id of remaining) await settle(id, "default");
      return { status: "completed" };
    }
    const startedAt = Date.now();
    for (const [index, id] of remaining.entries()) {
      if (args.signal.aborted) return { status: "failed" };
      if (index > 0 && sliceExpired({ startedAt, sliceMs: options.sliceMs, now: Date.now })) {
        const marker = yieldMarkerDraft(args.runId, {
          settled: settled.size + index,
          remaining: remaining.length - index,
          elapsedMs: Date.now() - startedAt,
        });
        await args.emit({ type: "policy.decided", payload: marker.payload });
        return { status: "yielded" };
      }
      await new Promise((resolve) => setTimeout(resolve, options.unitMs));
      await settle(id, "model");
    }
    return { status: "completed" };
  };
}

function yieldingMission(yieldsBeforeDone: number, seen: MissionRunArgs[]): MissionRunner {
  return async (args) => {
    seen.push(args);
    if (seen.length > yieldsBeforeDone) return { status: "completed" };
    await args.emit({
      type: "studio.unit.settled",
      payload: {
        unitId: unitId(seen.length),
        step: "fill",
        kind: "fill",
        source: "model",
        attempts: 1,
        modelsTried: 1,
        failures: [],
        ops: [],
      },
    });
    const marker = yieldMarkerDraft(args.runId, { settled: 1, remaining: 1, elapsedMs: 240_000 });
    await args.emit({ type: "policy.decided", payload: marker.payload });
    return { status: "yielded" };
  };
}

function recordingDriver(): ContinuationDriver & { requests: ContinuationRequest[] } {
  const requests: ContinuationRequest[] = [];
  return {
    name: "recording",
    requests,
    enqueue: (request) => {
      requests.push(request);
      return Promise.resolve({ accepted: true });
    },
  };
}

type WiredDeps = StudioTestDeps & { continuation?: ContinuationDriver };

function wiredDeps(
  runner: MissionRunner,
  overrides: Partial<ApiDeps> & { continuation?: ContinuationDriver } = {},
): WiredDeps {
  const { continuation, ...rest } = overrides;
  const deps = studioTestDeps(app, runner, {
    studio: () => Promise.resolve(createFakeStudioDeps()),
    ...rest,
  });
  return continuation === undefined ? deps : { ...deps, continuation };
}

async function firstSlice(
  runner: MissionRunner,
  deps: WiredDeps,
  lease?: RunLease,
): Promise<{ studio: StudioSession; runId: string }> {
  const studio = await session();
  const created = await createStudioRun(app, studio.session, { missionId: "studio", input }, deps);
  if (!created.ok) throw new Error("expected the run");
  const { ctx } = created.run;
  await executeRun({
    app,
    ctx,
    missionId: "studio",
    input: created.run.input,
    runner,
    registry: deps.registry,
    lease: lease ?? createDbLease(app, ctx),
    ...(deps.continuation === undefined ? {} : { continuation: deps.continuation }),
  });
  return { studio, runId: ctx.runId };
}

async function drain(deps: { tasks: (() => Promise<void>)[] }): Promise<void> {
  while (deps.tasks.length > 0) await Promise.all(deps.tasks.splice(0).map((task) => task()));
}

async function startYielded(runner: MissionRunner, overrides: Partial<ApiDeps> = {}) {
  const deps = wiredDeps(runner, overrides);
  const studio = await session();
  const started = await startStudioRun(studio, { missionId: "studio", input }, deps);
  if (!started.ok) throw new Error("expected the run to start");
  await drain(deps);
  return { deps, studio, runId: started.runId };
}

async function read(studio: StudioSession, runId: string) {
  const record = await getRunRecord(app, studio.session.userId, runId);
  if (record === null) throw new Error("expected the run record");
  return record;
}

const events = (studio: StudioSession, runId: string) =>
  readAllEvents(app, studio.session.userId, runId);

function workerLost(log: readonly RunEvent[]): boolean {
  return log.some(
    (event) => event.type === "run.failed" && event.payload.error.code === "worker_lost",
  );
}

beforeEach(async () => {
  await clearQuotas();
});

describe("a yielded run read by a page", () => {
  it("continues at once, with no quiet period and no worker-lost marker", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    const record = await read(studio, runId);
    expect(record.leaseExpiresAt).toBeNull();
    expect(Date.now() - (record.lastEventAt?.getTime() ?? 0)).toBeLessThan(30_000);

    await reviveOrSweep(app, studio.session.userId, record, deps);
    await drain(deps);

    expect(seen).toHaveLength(2);
    expect(seen[1]?.resumeFrom?.at(-1)).toSatisfy((event: RunEvent) => isYieldMarker(event));
    const log = await events(studio, runId);
    expect(resumeNotices(log)).toEqual([]);
    expect(log.at(-1)?.type).toBe("run.completed");
  });

  it("takes three yields in a row without reaching the resume cap", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(4, seen));
    for (let wake = 0; wake < 4; wake += 1) {
      await reviveOrSweep(app, studio.session.userId, await read(studio, runId), deps);
      await drain(deps);
    }
    const log = await events(studio, runId);
    expect(seen).toHaveLength(5);
    expect(countYields(log)).toBe(4);
    expect(resumeNotices(log)).toEqual([]);
    expect(workerLost(log)).toBe(false);
    expect(log.at(-1)?.type).toBe("run.completed");
  });

  it("fails a run handed off again and again with no unit settled", async () => {
    const seen: MissionRunArgs[] = [];
    const stalling: MissionRunner = async (args) => {
      seen.push(args);
      const marker = yieldMarkerDraft(args.runId, { settled: 0, remaining: 1, elapsedMs: 275_000 });
      await args.emit({ type: "policy.decided", payload: marker.payload });
      return { status: "yielded" };
    };
    const { deps, studio, runId } = await startYielded(stalling);
    for (let wake = 0; wake < 6; wake += 1) {
      const record = await read(studio, runId);
      if (record.status === "failed") break;
      await reviveOrSweep(app, studio.session.userId, record, deps);
      await drain(deps);
    }
    const log = await events(studio, runId);
    expect(log.at(-1)?.type).toBe("run.failed");
    expect(log.at(-1)).toMatchObject({ payload: { error: { code: "handoff_limit" } } });
    expect(countYields(log)).toBe(3);
    expect(seen).toHaveLength(3);
  });

  it("is resumed, not swept, when it is twenty hours old", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    await backdateRun(runId, 20 * HOUR);
    await reviveOrSweep(app, studio.session.userId, await read(studio, runId), {
      ...deps,
      now: () => new Date(Date.now() + 20 * HOUR),
    });
    await drain(deps);
    const log = await events(studio, runId);
    expect(seen).toHaveLength(2);
    expect(workerLost(log)).toBe(false);
    expect(log.at(-1)?.type).toBe("run.completed");
  });

  it("hands the mission its whole log, so the yield cap and a late wake-up are its decision", async () => {
    const wakes: WakeUp[] = [];
    const seen: MissionRunArgs[] = [];
    const mission = slicingMission({ units: 40, unitMs: 0, sliceMs: 0, wakes });
    const runner: MissionRunner = (args) => {
      seen.push(args);
      return mission(args);
    };
    const { deps, studio, runId } = await startYielded(runner);
    for (let wake = 0; wake < STUDIO_BUDGETS.maxYields + 2; wake += 1) {
      const record = await read(studio, runId);
      if (record.status === "completed") break;
      await reviveOrSweep(app, studio.session.userId, record, deps);
      await drain(deps);
    }
    expect(wakes.map((wake) => wake.decision)).toEqual([
      ...Array.from({ length: STUDIO_BUDGETS.maxYields }, () => "continue"),
      "final",
    ]);
    expect(wakes.at(-1)?.yields).toBe(STUDIO_BUDGETS.maxYields);
    for (const [index, args] of seen.entries())
      if (index > 0) expect(countYields(args.resumeFrom ?? [])).toBe(index);
    const log = await events(studio, runId);
    expect(new Set(settledUnits(log).map((unit) => unit.unitId)).size).toBe(40);
    expect(settledUnits(log).some((unit) => unit.source === "default")).toBe(true);
    expect(log.at(-1)?.type).toBe("run.completed");
  });

  it("keeps the worker-lost resume for a run that did not yield", async () => {
    const seen: MissionRunArgs[] = [];
    const deps = wiredDeps((args) => {
      seen.push(args);
      return Promise.resolve({ status: "completed" });
    });
    const studio = await session();
    const created = await createStudioRun(
      app,
      studio.session,
      { missionId: "studio", input },
      deps,
    );
    if (!created.ok) throw new Error("expected the run");
    const record = await read(studio, created.run.ctx.runId);
    await reviveOrSweep(app, studio.session.userId, record, {
      ...deps,
      now: () => new Date(Date.now() + 60_000),
    });
    await drain(deps);
    const log = await events(studio, created.run.ctx.runId);
    expect(seen).toHaveLength(1);
    expect(resumeNotices(log)).toHaveLength(1);
    expect(log.at(-1)?.type).toBe("run.completed");
  });
});

describe("each yield enqueues one continuation", () => {
  it("is called by execute-run once per yield, with the yield count as the attempt", async () => {
    const driver = recordingDriver();
    const seen: MissionRunArgs[] = [];
    const runner = yieldingMission(3, seen);
    const deps = wiredDeps(runner, { continuation: driver });
    const { studio, runId } = await firstSlice(runner, deps);
    expect(driver.requests).toEqual([{ runId, reason: "yield", attempt: 1 }]);
    for (let wake = 0; wake < 3; wake += 1) {
      await reviveOrSweep(app, studio.session.userId, await read(studio, runId), deps);
      await drain(deps);
    }
    expect(driver.requests).toEqual(
      [1, 2, 3].map((attempt) => ({ runId, reason: "yield", attempt })),
    );
    expect(seen).toHaveLength(4);
    expect((await read(studio, runId)).status).toBe("completed");
  });

  it("is not called for a run that completes, fails or never gets the lease", async () => {
    const driver = recordingDriver();
    for (const status of ["completed", "failed"] as const) {
      const runner: MissionRunner = () => Promise.resolve({ status });
      await firstSlice(runner, wiredDeps(runner, { continuation: driver }));
    }
    const seen: MissionRunArgs[] = [];
    const yields = yieldingMission(1, seen);
    const taken: RunLease = {
      ttlMs: 30_000,
      acquire: () => Promise.resolve(false),
      renew: () => Promise.resolve(false),
      release: () => Promise.resolve(),
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await firstSlice(yields, wiredDeps(yields, { continuation: driver }), taken);
    warn.mockRestore();
    expect(seen).toEqual([]);
    expect(driver.requests).toEqual([]);
  });
});

describe("two continuations of one run at the same time", () => {
  it("start one worker and settle no unit twice", async () => {
    const wakes: WakeUp[] = [];
    let calls = 0;
    const mission = slicingMission({ units: 12, unitMs: 5, sliceMs: 30, wakes });
    const runner: MissionRunner = (args) => {
      calls += 1;
      return mission(args);
    };
    const { deps, studio, runId } = await startYielded(runner);
    expect(calls).toBe(1);
    const message = { runId, reason: "yield" as const, attempt: 1 };
    const outcomes = await Promise.all([
      continueStudioRun(app, message, deps),
      continueStudioRun(app, message, deps),
      reviveOrSweep(app, studio.session.userId, await read(studio, runId), deps).then(() => "read"),
    ]);
    expect(outcomes.filter((outcome) => outcome === "continued").length).toBeLessThanOrEqual(1);
    expect(deps.tasks).toHaveLength(1);
    await drain(deps);
    expect(calls).toBe(2);
    const units = settledUnits(await events(studio, runId)).map((unit) => unit.unitId);
    expect(new Set(units).size).toBe(units.length);
  });

  it("leave a run that another instance holds to that instance", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    const ctx = { runId, workspaceId: studio.session.workspaceId, userId: studio.session.userId };
    const elsewhere = createDbLease(app, ctx, "web-another-instance");
    expect(await elsewhere.acquire()).toBe(true);
    const message = { runId, reason: "yield" as const, attempt: 1 };
    expect(await continueStudioRun(app, message, deps)).toBe("busy");
    await reviveOrSweep(app, studio.session.userId, await read(studio, runId), deps);
    expect(deps.tasks).toEqual([]);
    await elsewhere.release();
    expect(await continueStudioRun(app, message, deps)).toBe("continued");
    await drain(deps);
    expect(seen).toHaveLength(2);
  });
});

describe("POST /api/internal/studio/continue", () => {
  const post = (body: unknown, deps: ApiDeps, env: Record<string, string> = STUDIO_ON) =>
    handleContinue(
      studioTestRequest("/api/internal/studio/continue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      deps,
      env,
    );

  it("is not there while Studio or the queue path is off", async () => {
    const response = await post(
      { runId: randomUUID(), reason: "yield", attempt: 1 },
      wiredDeps(yieldingMission(0, [])),
      STUDIO_OFF,
    );
    expect(response.status).toBe(404);
  });

  it("continues a yielded studio run as its owner", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    const response = await post({ runId, reason: "yield", attempt: 1 }, deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "continued" });
    await drain(deps);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.scope).toEqual({
      workspaceId: studio.session.workspaceId,
      userId: studio.session.userId,
    });
  });

  it("changes nothing for a run that is unknown, finished, not a studio run or not yielded", async () => {
    const deps = wiredDeps(() => Promise.resolve({ status: "completed" }));
    const finished = await startYielded(() => Promise.resolve({ status: "completed" }));
    const quiet = await session();
    const notYielded = await createStudioRun(
      app,
      quiet.session,
      { missionId: "studio", input },
      deps,
    );
    if (!notYielded.ok) throw new Error("expected the run");
    const other = await session();
    const { createRunRecord, appendEvent } = await import("../runs");
    const xray = await createRunRecord(app, other.session, {
      missionId: "company-xray",
      input: { url: "https://example.com" },
      execution: "live",
    });
    const marker = yieldMarkerDraft(xray.runId, { settled: 1, remaining: 1, elapsedMs: 1 });
    await appendEvent(
      app,
      { runId: xray.runId, workspaceId: other.session.workspaceId, userId: other.session.userId },
      { type: "policy.decided", payload: marker.payload },
    );
    const cases = [
      { runId: randomUUID(), owner: null },
      { runId: finished.runId, owner: finished.studio },
      { runId: notYielded.run.ctx.runId, owner: quiet },
      { runId: xray.runId, owner: other },
    ];
    for (const { runId, owner } of cases) {
      const before = owner === null ? [] : await events(owner, runId);
      const response = await post({ runId, reason: "yield", attempt: 1 }, deps);
      expect(response.status, runId).toBe(200);
      expect(await response.json()).toEqual({ outcome: "not_continuable" });
      expect(deps.tasks).toEqual([]);
      if (owner !== null) expect(await events(owner, runId)).toEqual(before);
    }
  });

  it("refuses a body that names a workspace or a user, or is not one small JSON message", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    const base = { runId, reason: "yield", attempt: 1 };
    for (const body of [
      { ...base, workspaceId: studio.session.workspaceId },
      { ...base, userId: studio.session.userId },
      { ...base, workspaceId: studio.session.workspaceId, userId: studio.session.userId },
      { ...base, owner: { userId: studio.session.userId } },
      { runId, reason: "yield" },
      [base],
      "not json",
      JSON.stringify({ ...base, padding: "x".repeat(2_000) }),
    ]) {
      const response = await post(body, deps);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        "invalid_request",
      );
    }
    const plain = await handleContinue(
      studioTestRequest("/api/internal/studio/continue", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify(base),
      }),
      deps,
      STUDIO_ON,
    );
    expect(plain.status).toBe(400);
    expect(deps.tasks).toEqual([]);
    expect(seen).toHaveLength(1);
  });

  it("refuses the fifth call for one run inside a minute", async () => {
    const deps = wiredDeps(() => Promise.resolve({ status: "completed" }));
    const runId = randomUUID();
    const limit = STUDIO_QUOTAS["continue.run.minute"].limit;
    expect(limit).toBe(4);
    for (let call = 0; call < limit; call += 1)
      expect((await post({ runId, reason: "yield", attempt: 1 }, deps)).status).toBe(200);
    const refused = await post({ runId, reason: "yield", attempt: 1 }, deps);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post({ runId: randomUUID(), reason: "yield", attempt: 1 }, deps)).status).toBe(
      200,
    );
  });

  it("applies the same checks to a message delivered by the queue", async () => {
    const seen: MissionRunArgs[] = [];
    const { deps, studio, runId } = await startYielded(yieldingMission(1, seen));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const deliver = (payload: unknown) =>
      handleQueueDelivery(
        new Request("https://delegate.example/api/internal/studio/continue", {
          method: "POST",
          body: JSON.stringify(payload),
        }),
        deps,
      );
    expect(
      (await deliver({ runId, reason: "yield", attempt: 1, userId: studio.session.userId })).status,
    ).toBe(200);
    expect(deps.tasks).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect((await deliver({ runId, reason: "yield", attempt: 1 })).status).toBe(200);
    await drain(deps);
    expect(seen).toHaveLength(2);
    expect(queue.deliveries).toHaveLength(2);
  });
});

async function seedRetention(studio: StudioSession) {
  const { workspaceId, userId } = studio.session;
  return asOwner(async () => {
    const [run] = await app.db
      .insert(runs)
      .values({ workspaceId, mission: "studio", input: {}, createdBy: userId })
      .returning();
    const [kept] = await app.db
      .insert(studioProjects)
      .values({ workspaceId, createdBy: userId, name: "Keeps a link", archetype: "landing" })
      .returning();
    const [expiring] = await app.db
      .insert(studioProjects)
      .values({ workspaceId, createdBy: userId, name: "Past its week", archetype: "landing" })
      .returning();
    if (run === undefined || kept === undefined || expiring === undefined)
      throw new Error("seed failed");
    const spec = sampleSpec(kept.id);
    const [version] = await app.db
      .insert(studioVersions)
      .values({
        projectId: kept.id,
        workspaceId,
        number: 0,
        runId: run.id,
        label: "First version",
        spec,
        specHash: specHash(spec),
        outputHash: "b".repeat(64),
        kitVersion: spec.kitVersion,
        mode: "fallback",
        status: "checked",
        blocks: fillCounts(spec),
      })
      .returning();
    if (version === undefined) throw new Error("seed failed");
    const slug = publicationSlug();
    await app.db.insert(studioPublications).values({
      projectId: kept.id,
      workspaceId,
      versionId: version.id,
      slug,
      status: "live",
      specHash: version.specHash,
      outputHash: version.outputHash,
      kitVersion: version.kitVersion,
      runId: run.id,
      githubUserId: 4242,
      githubLogin: "octocat",
      createdAt: new Date(Date.now() - 2 * DAY),
      expiresAt: new Date(Date.now() - HOUR),
    });
    await app.db
      .update(studioProjects)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(studioProjects.id, expiring.id));
    const [demo] = await app.db
      .insert(runs)
      .values({
        workspaceId,
        mission: "company-xray",
        input: {},
        createdAt: new Date(Date.now() - 91 * DAY),
      })
      .returning();
    if (demo === undefined) throw new Error("seed failed");
    await app.db
      .insert(runEvents)
      .values({ runId: demo.id, workspaceId, seq: 1, type: "run.created" });
    return { slug, expiringProject: expiring.id, demoRun: demo.id };
  });
}

describe("GET /api/internal/studio/sweep", () => {
  const sweep = (deps: ApiDeps, env: Record<string, string> = NO_ENV, headers = {}) =>
    handleSweep(studioTestRequest("/api/internal/studio/sweep", { headers }), deps, env);

  it("runs retention with Studio switched off, skipping the stalled wake, then refuses a second run inside ten minutes", async () => {
    const studio = await session();
    const seeded = await seedRetention(studio);
    const deps = wiredDeps(() => Promise.resolve({ status: "completed" }));

    const response = await sweep(deps, { DELEGATE_STUDIO: "0" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const report = (await response.json()) as {
      retention: { purgedRuns: number; expiredProjects: number; expiredPublications: number };
      stalled: { skipped: boolean };
    };
    expect(report.retention.purgedRuns).toBeGreaterThanOrEqual(1);
    expect(report.retention.expiredProjects).toBeGreaterThanOrEqual(1);
    expect(report.retention.expiredPublications).toBeGreaterThanOrEqual(1);
    expect(report.stalled.skipped).toBe(true);
    expect(Object.keys(report).sort()).toEqual(["retention", "stalled"]);

    await asOwner(async () => {
      const [link] = await app.db
        .select({ status: studioPublications.status })
        .from(studioPublications)
        .where(eq(studioPublications.slug, seeded.slug));
      expect(link?.status).toBe("expired");
      expect(
        await app.db
          .select()
          .from(studioProjects)
          .where(eq(studioProjects.id, seeded.expiringProject)),
      ).toEqual([]);
      expect(await app.db.select().from(runs).where(eq(runs.id, seeded.demoRun))).toEqual([]);
    });

    const again = await sweep(deps, { DELEGATE_STUDIO: "0" });
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(again.headers.get("retry-after"))).toBeLessThanOrEqual(600);
  });

  it("requires CRON_SECRET only when it happens to be set", async () => {
    const deps = wiredDeps(() => Promise.resolve({ status: "completed" }));
    const env = { CRON_SECRET: "cron-secret-of-sixteen-plus" };
    for (const authorization of [undefined, "Bearer wrong", "cron-secret-of-sixteen-plus"]) {
      const headers = authorization === undefined ? {} : { authorization };
      expect((await sweep(deps, env, headers)).status).toBe(401);
    }
    expect(
      (await sweep(deps, env, { authorization: "Bearer cron-secret-of-sixteen-plus" })).status,
    ).toBe(200);
    await clearQuotas();
    expect((await sweep(deps, { CRON_SECRET: "  " })).status).toBe(200);
  });

  it("finishes a yielded build nobody reads: the mission runs its final slice", async () => {
    const wakes: WakeUp[] = [];
    let offset = 0;
    const runner = slicingMission({
      units: 30,
      unitMs: 0,
      sliceMs: 0,
      wakes,
      clockOffsetMs: () => offset,
    });
    const { deps, studio, runId } = await startYielded(runner);
    expect(wakes).toHaveLength(1);
    await backdateRun(runId, 20 * HOUR);
    offset = 20 * HOUR;

    const response = await sweep(deps, STUDIO_ON);
    const report = (await response.json()) as {
      stalled: { checked: number; continued: number; skipped: boolean };
    };
    expect(report.stalled.skipped).toBe(false);
    expect(report.stalled.checked).toBeLessThanOrEqual(SWEEP_STALLED_LIMIT);
    expect(report.stalled.continued).toBeGreaterThanOrEqual(1);
    await drain(deps);

    expect(wakes.filter((wake) => wake.runId === runId).map((wake) => wake.decision)).toEqual([
      "continue",
      "final",
    ]);
    const log = await events(studio, runId);
    const units = settledUnits(log);
    expect(new Set(units.map((unit) => unit.unitId)).size).toBe(30);
    expect(units.filter((unit) => unit.source === "default").length).toBeGreaterThan(0);
    expect(workerLost(log)).toBe(false);
    expect(log.at(-1)?.type).toBe("run.completed");
  });
});

describe("measured: a build of 30 units with a one-second slice and no open tab", () => {
  it("yields several times and finishes through the in-process driver", async ({ annotate }) => {
    const wakes: WakeUp[] = [];
    const runner = slicingMission({ units: 30, unitMs: 120, sliceMs: 1_000, wakes });
    const running: Promise<void>[] = [];
    const driver = timerDriver({
      wake: (message) => continueStudioRun(app, message, deps),
      delayMs: 20,
    });
    const deps = wiredDeps(runner, {
      schedule: (task) => {
        running.push(task());
      },
      continuation: driver,
    });
    const started = Date.now();
    const { studio, runId } = await firstSlice(runner, deps);
    await vi.waitFor(
      async () => {
        expect((await read(studio, runId)).status).toBe("completed");
      },
      { timeout: 20_000, interval: 50 },
    );
    await Promise.all(running);
    const elapsedMs = Date.now() - started;
    const log = await events(studio, runId);
    const yields = countYields(log);
    await annotate(`30 units, 1 s slice: ${String(yields)} yields, ${String(elapsedMs)} ms`);
    expect(yields).toBeGreaterThanOrEqual(2);
    expect(yields).toBeLessThan(STUDIO_BUDGETS.maxYields);
    expect(wakes.every((wake) => wake.decision === "continue")).toBe(true);
    const units = settledUnits(log);
    expect(units).toHaveLength(30);
    expect(units.every((unit) => unit.source === "model")).toBe(true);
    expect(resumeNotices(log)).toEqual([]);
  }, 30_000);
});
