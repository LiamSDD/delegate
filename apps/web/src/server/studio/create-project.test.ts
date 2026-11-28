import { randomUUID } from "node:crypto";

import { foldRun, type ChildStartedPayload } from "@delegate/runtime";
import { StudioCreateInputSchema, type StudioMissionDeps } from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createAutopilotRun } from "../autopilot";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { createRunRecord, getRunRecord, listRuns, readAllEvents } from "../runs";
import { resolveGuest } from "../session";
import {
  branchName,
  buildQuotaTakes,
  createStudioProject,
  launchStudioChild,
  projectLimitMessage,
} from "./create-project";
import { studioMissionDeps } from "./deps";
import { studioStore } from "./store";
import { STUDIO_ON, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const GOAL = "Make a landing page for my dog-walking business in Leeds";
const AT = "2026-11-25T10:00:00.000Z";

async function guest() {
  return (await resolveGuest(app, undefined, STUDIO_TEST_SECRET)).session;
}

function goalBrief() {
  return {
    missionId: "custom-goal",
    status: "complete",
    goal: GOAL,
    objective: "Get more dog-walking bookings in Leeds",
    company: null,
    sources: [
      {
        sourceId: "S1",
        url: "https://paws.example/",
        title: "Paws on the Aire",
        fetchedAt: AT,
        kind: "company_site",
        quotes: [],
      },
    ],
    sourceMix: { company_site: 1 },
    rankFormula: "impact ÷ effort",
    generatedAt: AT,
    promptVersions: [],
    workstreams: [
      {
        name: "Offer",
        findings: [{ text: "Group walks along the River Aire cost £14.", citations: ["S1"] }],
      },
    ],
    actions: [],
    risks: [],
    openQuestions: [],
  };
}

function autopilotRunner(): { runner: MissionRunner; calls: MissionRunArgs[] } {
  const calls: MissionRunArgs[] = [];
  return {
    calls,
    runner: async (args) => {
      calls.push(args);
      if (args.missionId === "custom-goal") {
        await args.emit({
          type: "artifact.created",
          payload: {
            artifactId: "brief",
            kind: "goal-brief",
            title: "Goal brief",
            version: 1,
            content: goalBrief(),
          },
        });
        await args.emit({
          type: "artifact.created",
          payload: {
            artifactId: "next",
            kind: "next-actions",
            title: "Next actions",
            version: 1,
            content: { missionId: "custom-goal", actions: [] },
          },
        });
      }
      return { status: "completed" };
    },
  };
}

function deps(runner: MissionRunner | null, wrap = (parts: StudioMissionDeps) => parts) {
  return studioTestDeps(app, runner, {
    studio: async (target, ctx) => {
      const parts = await studioMissionDeps(target, ctx, STUDIO_ON);
      return parts === undefined ? undefined : wrap(parts);
    },
  });
}

async function drain(wired: { tasks: (() => Promise<void>)[] }): Promise<void> {
  for (let round = 0; round < 50 && wired.tasks.length > 0; round += 1)
    await wired.tasks.shift()?.();
}

describe("Autopilot ends a goal in a Studio build", () => {
  it("runs brief then studio: the child has the parent link, a project, version 0, and settles the parent", async () => {
    const session = await guest();
    const recorder = autopilotRunner();
    const wired = deps(recorder.runner);
    const parentRunId = await createAutopilotRun(app, session, { goal: GOAL }, wired);
    await drain(wired);

    expect(recorder.calls.map((args) => args.missionId)).toEqual(["custom-goal", "studio"]);
    const parent = foldRun(await readAllEvents(app, session.userId, parentRunId));
    expect(parent.children.map((child) => child.missionId)).toEqual(["custom-goal", "studio"]);
    expect(parent.status).toBe("completed");

    const studioChild = parent.children[1];
    if (studioChild === undefined) throw new Error("expected a studio child");
    const input = StudioCreateInputSchema.parse(studioChild.input);
    expect(input.content?.facts[0]).toMatchObject({
      text: "Group walks along the River Aire cost £14.",
      sourceUrl: "https://paws.example/",
    });

    const [created] = await readAllEvents(app, session.userId, studioChild.childRunId);
    expect(created).toMatchObject({
      type: "run.created",
      payload: {
        missionId: "studio",
        input: { parentRunId },
        autopilot: { parentRunId, nodeId: "studio" },
      },
    });
    const childEvents = await readAllEvents(app, session.userId, studioChild.childRunId);
    expect(childEvents.slice(0, 3).map((event) => event.type)).toEqual([
      "run.created",
      "studio.unit.settled",
      "studio.version.committed",
    ]);
    const store = studioStore(app, session);
    expect(await store.getVersion(input.projectId, input.scaffoldVersionId)).toMatchObject({
      number: 0,
      status: "scaffold",
      runId: studioChild.childRunId,
    });
    expect(recorder.calls[1]?.input).toMatchObject({ scaffoldVersionId: input.scaffoldVersionId });
    const runs = await listRuns(app, session, 20);
    expect(runs.map((run) => run.mission).sort()).toEqual(["autopilot", "custom-goal", "studio"]);
    expect(runs.some((run) => run.mission === "studio-ship")).toBe(false);
  });

  it("records a failed child, and settles the parent, when the build cannot be created", async () => {
    const session = await guest();
    const recorder = autopilotRunner();
    const wired = deps(recorder.runner, (parts) => ({
      ...parts,
      store: {
        ...parts.store,
        createProject: () => Promise.resolve({ ok: false, refusal: "project_limit" }),
      },
    }));
    const parentRunId = await createAutopilotRun(app, session, { goal: GOAL }, wired);
    await drain(wired);
    expect(recorder.calls.map((args) => args.missionId)).toEqual(["custom-goal"]);
    const parent = foldRun(await readAllEvents(app, session.userId, parentRunId));
    expect(parent.status).toBe("failed");
    const child = parent.children[1];
    expect(child?.outcome?.status).toBe("failed");
    expect(child?.outcome?.error?.message).toContain("projects");
  });

  it("refuses a hand-off that does not parse, with a failed child the parent can read", async () => {
    const session = await guest();
    const wired = deps(autopilotRunner().runner);
    const { runId } = await createRunRecord(app, session, {
      missionId: "autopilot",
      input: { goal: GOAL },
      execution: "live",
    });
    const started: ChildStartedPayload = {
      childRunId: randomUUID(),
      nodeId: "studio",
      missionId: "studio",
      label: "Studio build",
      input: { mode: "create", brief: "x" },
      approvals: { plan: "auto", sideEffects: "none" },
    };
    await launchStudioChild(
      app,
      { runId, workspaceId: session.workspaceId, userId: session.userId },
      started,
      wired,
    );
    const child = await getRunRecord(app, session.userId, started.childRunId);
    expect(child?.status).toBe("failed");
    expect(await studioStore(app, session).listProjects(10)).toEqual([]);
  });
});

describe("the create flow's parts", () => {
  it("takes the workspace quota always and the address quotas only when an address is known", () => {
    const session = { userId: randomUUID(), workspaceId: randomUUID() };
    expect(buildQuotaTakes(session, null, true, 10).map((take) => take.scope)).toEqual([
      "build.workspace.hour",
    ]);
    const takes = buildQuotaTakes(session, "203.0.113.4", true, 5_000);
    expect(takes.map((take) => [take.scope, take.subject, take.limit, take.cost])).toEqual([
      ["build.workspace.hour", session.workspaceId, 6, undefined],
      ["build.ip.day", "203.0.113.4", 40, undefined],
      ["storage.ip.day", "203.0.113.4", 4_096, 5],
    ]);
    expect(buildQuotaTakes(session, "203.0.113.4", false, 50 * 1024 * 1024).at(-1)).toMatchObject({
      limit: 8_192,
      cost: 1_000,
    });
  });

  it("answers the build quota with its own copy and a retry time, before any project exists", async () => {
    const session = await guest();
    const wired = deps(autopilotRunner().runner);
    const quotas = (await studioMissionDeps(app, { ...session, runId: randomUUID() }, STUDIO_ON))
      ?.quotas;
    for (let index = 0; index < 4; index += 1)
      await quotas?.take({
        scope: "storage.ip.day",
        subject: "203.0.113.99",
        limit: 4_096,
        windowSeconds: 86_400,
        cost: 1_000,
      });
    const refused = await createStudioProject(
      app,
      session,
      { brief: "A landing page for my bakery" },
      wired,
      { address: "203.0.113.99", bodyBytes: 200 * 1024 },
    );
    expect(await studioStore(app, session).listProjects(10)).toEqual([]);
    expect(refused).toMatchObject({
      ok: false,
      failure: { status: 429, code: "rate_limited" },
    });
    if (refused.ok) return;
    expect(refused.failure.message).toContain("This network has stored");
    expect(refused.failure.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("names copy honestly", () => {
    expect(projectLimitMessage("guest", 3)).toBe(
      "This workspace has 3 of 3 projects, the most it can keep at a time. Download or delete one to start another.",
    );
    expect(projectLimitMessage("guest", 3)).not.toMatch(/guest|GitHub/i);
    expect(projectLimitMessage("member", 50)).toBe(
      "This workspace has 50 of 50 projects, the most it can keep at a time. Download or delete one to start another.",
    );
    expect(branchName("A".repeat(80))).toHaveLength(80);
    expect(branchName("Paws")).toBe("Paws (branch)");
  });
});
