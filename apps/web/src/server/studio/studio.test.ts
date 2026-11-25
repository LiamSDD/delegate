import { foldRun, yieldMarkerDraft } from "@delegate/runtime";
import { AiGatewayResponseSchema, STUDIO_COPY, type StudioMissionDeps } from "@delegate/studio";
import { createFakeStudioDeps } from "@delegate/studio/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { missionPanel } from "@/components/run/panels/registry";
import { isExecutableMission, isFeatureMission, missionLabel } from "@/lib/m2-contract";
import { resumeDecision } from "@/lib/runs/resume";
import { studioRunSummary } from "@/lib/studio/run-summary";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { createFakeRunner } from "../fake-runner";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { createRunRegistry } from "../run-registry";
import { readAllEvents } from "../runs";
import { createRateLimiter } from "../session";
import { handleAiGateway, handleAiPreflight } from "./ai-api";
import { handleContinue, handleSweep } from "./continuation-api";
import { studioContinuation } from "./continuation";
import { isStudioReady, studioMissionDeps, studioReadiness } from "./deps";
import { guardStudio, studioSession } from "./http";
import { handleHostedContent, handlePreviewContent } from "./preview-api";
import {
  handleCreateChange,
  handleCreateProject,
  handleGetProject,
  handleListProjects,
} from "./projects-api";
import { handleExport, handleReportPublication, handleStartShip } from "./ship-api";
import { startStudioRun } from "./start-run";

const ORIGIN = "http://localhost:3000";
const OFF = { NODE_ENV: "production" };
const ON = { NODE_ENV: "development", DELEGATE_STUDIO: "1" };
const PROJECT = "11111111-1111-4111-8111-111111111111";
const secret = "s".repeat(32);

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function deps(
  runner: MissionRunner | null,
  overrides: Partial<ApiDeps> = {},
): ApiDeps & { tasks: (() => Promise<void>)[] } {
  const tasks: (() => Promise<void>)[] = [];
  return {
    app: () => Promise.resolve(app),
    secret: () => secret,
    guestLimiter: createRateLimiter({ limit: 5, windowMs: 3_600_000 }),
    ipLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    registry: createRunRegistry(),
    runner: () =>
      runner === null
        ? { execution: "simulated", run: createFakeRunner({ delayMs: 0 }) }
        : { execution: "live", run: runner },
    schedule: (task) => {
      tasks.push(task);
    },
    production: false,
    tasks,
    ...overrides,
  };
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${ORIGIN}${path}`, {
    ...init,
    headers: { origin: ORIGIN, host: "localhost:3000", ...(init.headers as object) },
  });
}

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe("studio API stubs", () => {
  const handlers: [string, (env: Record<string, string>) => Promise<Response>][] = [
    [
      "list projects",
      (env) => handleListProjects(request("/api/studio/projects"), deps(null), env),
    ],
    [
      "create project",
      (env) =>
        handleCreateProject(request("/api/studio/projects", { method: "POST" }), deps(null), env),
    ],
    ["get project", (env) => handleGetProject(request("/x"), PROJECT, deps(null), env)],
    [
      "change",
      (env) => handleCreateChange(request("/x", { method: "POST" }), PROJECT, deps(null), env),
    ],
    ["export", (env) => handleExport(request("/x"), PROJECT, deps(null), env)],
    ["ship", (env) => handleStartShip(request("/x", { method: "POST" }), PROJECT, deps(null), env)],
    [
      "report",
      (env) =>
        handleReportPublication(request("/x", { method: "POST" }), "s".repeat(22), deps(null), env),
    ],
    ["continue", (env) => handleContinue(request("/x", { method: "POST" }), deps(null), env)],
    ["sweep", (env) => handleSweep(request("/x"), deps(null), env)],
  ];

  it.each(handlers)("%s answers 404 not_available while the flag is off", async (_name, call) => {
    const response = await call(OFF);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(await errorCode(response)).toBe("not_available");
  });

  it.each(handlers)(
    "%s answers 501, not a pretend result, when switched on early",
    async (_name, call) => {
      const response = await call(ON);
      expect(response.status).toBe(501);
      expect(await errorCode(response)).toBe("not_implemented");
    },
  );

  it("never serves content, a cookie or a CORS grant from the content routes yet", async () => {
    for (const env of [OFF, ON])
      for (const response of [
        await handlePreviewContent(request("/x"), "v1.a.b", ["index.html"], deps(null), env),
        await handleHostedContent(request("/x"), "s".repeat(22), undefined, deps(null), env),
      ]) {
        expect([404, 501]).toContain(response.status);
        expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(await response.text()).toBe(`${STUDIO_COPY.notAvailable.title}\n`);
      }
  });

  it("answers the AI gateway in its contract shape, with no CORS grant", async () => {
    const response = await handleAiGateway(
      request("/api/studio/ai/v1", { method: "POST" }),
      deps(null),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(AiGatewayResponseSchema.parse(await response.json())).toMatchObject({
      ok: false,
      error: { code: "not_available" },
    });
    const preflight = handleAiPreflight(request("/api/studio/ai/v1", { method: "OPTIONS" }), OFF);
    expect(preflight.status).toBe(404);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("guards each surface on its own flag", () => {
    expect(guardStudio(OFF)?.status).toBe(404);
    expect(guardStudio(OFF, "sharing")?.status).toBe(404);
    expect(guardStudio(ON)).toBeNull();
  });
});

describe("studio wiring", () => {
  it("reports what is not built and hands the runtime no dependencies until everything is", async () => {
    expect(studioReadiness()).toEqual({ kit: false, checks: false, store: false });
    expect(isStudioReady()).toBe(false);
    expect(isStudioReady({ kit: true, checks: true, store: true })).toBe(true);
    const ctx = { runId: PROJECT, workspaceId: PROJECT, userId: PROJECT };
    expect(await studioMissionDeps(app, ctx, ON)).toBeUndefined();
    expect(await studioMissionDeps(app, ctx, OFF)).toBeUndefined();
  });

  it("keeps read-triggered resume as the baseline continuation driver", async () => {
    const driver = studioContinuation();
    expect(driver.name).toBe("read-triggered");
    expect(
      await driver.enqueue({
        runId: PROJECT,
        workspaceId: PROJECT,
        userId: PROJECT,
        reason: "yield",
        attempt: 1,
      }),
    ).toEqual({ accepted: false });
  });

  it("treats studio missions as executable and resumable, with labels and run panels", () => {
    for (const mission of ["studio", "studio-ship"]) {
      expect(isExecutableMission(mission)).toBe(true);
      expect(isFeatureMission(mission)).toBe(true);
      expect(missionPanel(mission)).toBeDefined();
      expect(
        resumeDecision(
          {
            terminal: false,
            execution: "live",
            mission,
            leaseExpiresAt: null,
            lastEventAt: new Date(0),
            createdAt: new Date(0),
            activeHere: false,
            resumes: 0,
          },
          new Date(60_000),
        ),
      ).toBe("resume");
    }
    expect(missionLabel("studio")).toBe("Studio");
    expect(isFeatureMission("company-xray")).toBe(false);
    expect(missionPanel("company-xray")).toBeUndefined();
    expect(missionPanel("toString")).toBeUndefined();
  });

  it("refuses cross-origin writes and issues a guest session for same-origin ones", async () => {
    const cross = await studioSession(
      new Request(`${ORIGIN}/api/studio/projects`, {
        method: "POST",
        headers: { origin: "https://attacker.example", host: "localhost:3000" },
      }),
      deps(null),
      { write: true },
    );
    expect(cross instanceof Response && cross.status).toBe(403);
    const opaque = await studioSession(
      new Request(`${ORIGIN}/api/studio/projects`, {
        method: "POST",
        headers: { origin: "null", host: "localhost:3000" },
      }),
      deps(null),
      { write: true },
    );
    expect(opaque instanceof Response && opaque.status).toBe(403);
    const same = await studioSession(
      request("/api/studio/projects", { method: "POST" }),
      deps(null),
      {
        write: true,
      },
    );
    if (same instanceof Response) throw new Error("expected a session");
    expect(same.via).toBe("cookie");
    expect(same.headers["Set-Cookie"]).toContain("HttpOnly");
  });
});

describe("startStudioRun", () => {
  const input = { mode: "create" as const, projectId: PROJECT, brief: "A habit tracker" };

  async function session() {
    const studio = await studioSession(
      request("/api/studio/projects", { method: "POST" }),
      deps(null),
      {
        write: true,
      },
    );
    if (studio instanceof Response) throw new Error("expected a session");
    return studio;
  }

  it("refuses the simulated runner instead of pretending to build", async () => {
    const started = await startStudioRun(
      await session(),
      { missionId: "studio", input },
      deps(null),
    );
    expect(started.ok).toBe(false);
    expect(!started.ok && started.response.status).toBe(503);
  });

  it("creates a studio run, passes the mission its dependencies and leaves a yielded run open", async () => {
    const seen: MissionRunArgs[] = [];
    const fake = createFakeStudioDeps();
    const missionDeps: StudioMissionDeps = fake;
    const runner: MissionRunner = async (args) => {
      seen.push(args);
      const marker = yieldMarkerDraft(args.runId, { settled: 3, remaining: 5, elapsedMs: 240_000 });
      if (marker.type !== "policy.decided") throw new Error("unexpected marker");
      await args.emit({ type: marker.type, payload: marker.payload });
      return { status: "yielded" };
    };
    const wired = deps(runner, { studio: () => Promise.resolve(missionDeps) });
    const studio = await session();
    const started = await startStudioRun(studio, { missionId: "studio", input }, wired);
    if (!started.ok) throw new Error("expected the run to start");
    await Promise.all(wired.tasks.map((task) => task()));

    expect(seen[0]).toMatchObject({ missionId: "studio", input });
    expect(seen[0]?.studio).toBe(missionDeps);
    const events = await readAllEvents(studio.app, studio.session.userId, started.runId);
    expect(events.map((event) => event.type)).toEqual(["run.created", "policy.decided"]);
    expect(foldRun(events).status).toBe("planning");
  });

  it("still closes a run whose mission reports a failure", async () => {
    const runner: MissionRunner = () => Promise.resolve({ status: "failed" });
    const wired = deps(runner);
    const studio = await session();
    const started = await startStudioRun(studio, { missionId: "studio", input }, wired);
    if (!started.ok) throw new Error("expected the run to start");
    await Promise.all(wired.tasks.map((task) => task()));
    const events = await readAllEvents(studio.app, studio.session.userId, started.runId);
    expect(events.at(-1)?.type).toBe("run.failed");
  });
});

describe("studioRunSummary", () => {
  it("is empty for a run with no studio events and labels a fallback version honestly", () => {
    expect(studioRunSummary(null)).toBeNull();
    const state = foldRun([
      {
        runId: "r",
        seq: 1,
        at: "2026-11-25T10:00:00.000Z",
        type: "run.created",
        payload: {
          workspaceId: "w",
          missionId: "studio",
          input: {},
          actor: { type: "guest", id: "g" },
          budget: { maxTokens: 1, maxMicroUsd: 0 },
        },
      },
      {
        runId: "r",
        seq: 2,
        at: "2026-11-25T10:00:01.000Z",
        type: "studio.version.committed",
        payload: {
          projectId: PROJECT,
          versionId: "22222222-2222-4222-8222-222222222222",
          number: 1,
          parentVersionId: null,
          specHash: "a".repeat(64),
          outputHash: "b".repeat(64),
          kitVersion: "1.0.0",
          mode: "fallback",
          status: "checked",
          blocks: { total: 2, model: 0, default: 2, user: 0, sample: 0 },
        },
      },
    ]);
    expect(studioRunSummary(state)?.version).toMatchObject({
      number: 1,
      badge: STUDIO_COPY.fallback.badge,
      href: `/studio/${PROJECT}?version=22222222-2222-4222-8222-222222222222`,
    });
  });
});
