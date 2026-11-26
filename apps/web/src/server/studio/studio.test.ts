import { foldRun, yieldMarkerDraft } from "@delegate/runtime";
import { STUDIO_COPY, type StudioMissionDeps } from "@delegate/studio";
import { createFakeStudioDeps } from "@delegate/studio/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { missionPanel } from "@/components/run/panels/registry";
import { isExecutableMission, isFeatureMission, missionLabel } from "@/lib/m2-contract";
import { resumeDecision } from "@/lib/runs/resume";
import { studioRunSummary } from "@/lib/studio/run-summary";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { readAllEvents } from "../runs";
import { isStudioReady, studioMissionDeps, studioReadiness } from "./deps";
import { guardStudio, studioSession } from "./http";
import { studioMcpBackend } from "./mcp-backend";
import { startStudioRun } from "./start-run";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  studioTestDeps,
  studioTestRequest,
} from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const deps = (runner: MissionRunner | null = null, overrides = {}) =>
  studioTestDeps(app, runner, overrides);

describe("studio wiring", () => {
  it("guards each surface on its own flag", () => {
    expect(guardStudio(STUDIO_OFF)?.status).toBe(404);
    expect(guardStudio(STUDIO_OFF, "sharing")?.status).toBe(404);
    expect(guardStudio(STUDIO_ON)).toBeNull();
  });

  it("hands the runtime no dependencies while Studio is off or a part is missing", async () => {
    const readiness = studioReadiness();
    expect(isStudioReady()).toBe(readiness.kit && readiness.checks && readiness.store);
    expect(isStudioReady({ kit: true, checks: true, store: false })).toBe(false);
    expect(isStudioReady({ kit: true, checks: true, store: true })).toBe(true);
    const ctx = { runId: PROJECT, workspaceId: PROJECT, userId: PROJECT };
    expect(await studioMissionDeps(app, ctx, STUDIO_OFF)).toBeUndefined();
    if (!isStudioReady()) expect(await studioMissionDeps(app, ctx, STUDIO_ON)).toBeUndefined();
  });

  it("offers no MCP tools while Studio is off", async () => {
    const session = await studioSession(studioTestRequest("/x"), deps(), { write: false });
    if (session instanceof Response) throw new Error("expected a session");
    const context = { ...session, deps: deps(), origin: STUDIO_TEST_ORIGIN, ip: "203.0.113.7" };
    if (!isStudioReady()) expect(studioMcpBackend(context)).toBeUndefined();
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
    for (const origin of ["https://attacker.example", "null"]) {
      const refused = await studioSession(
        new Request(`${STUDIO_TEST_ORIGIN}/api/studio/projects`, {
          method: "POST",
          headers: { origin, host: "localhost:3000" },
        }),
        deps(),
        { write: true },
      );
      expect(refused instanceof Response && refused.status, origin).toBe(403);
    }
    const same = await studioSession(
      studioTestRequest("/api/studio/projects", { method: "POST" }),
      deps(),
      { write: true },
    );
    if (same instanceof Response) throw new Error("expected a session");
    expect(same.via).toBe("cookie");
    expect(same.headers["Set-Cookie"]).toContain("HttpOnly");
  });
});

describe("startStudioRun", () => {
  const input = {
    mode: "create" as const,
    projectId: PROJECT,
    scaffoldVersionId: "22222222-2222-4222-8222-222222222222",
    brief: "A habit tracker",
  };

  async function session() {
    const studio = await studioSession(
      studioTestRequest("/api/studio/projects", { method: "POST" }),
      deps(),
      { write: true },
    );
    if (studio instanceof Response) throw new Error("expected a session");
    return studio;
  }

  it("refuses the simulated runner instead of pretending to build", async () => {
    const started = await startStudioRun(await session(), { missionId: "studio", input }, deps());
    expect(started.ok).toBe(false);
    expect(!started.ok && started.response.status).toBe(503);
  });

  it("creates a studio run, passes the mission its dependencies and leaves a yielded run open", async () => {
    const seen: MissionRunArgs[] = [];
    const missionDeps: StudioMissionDeps = createFakeStudioDeps();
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
    const wired = deps(() => Promise.resolve({ status: "failed" }));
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
