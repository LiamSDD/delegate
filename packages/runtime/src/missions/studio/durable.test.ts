import { STUDIO_BUDGETS } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { endedWithYield, isYieldMarker, yieldMarkerDraft } from "../../durable/yield";
import { type RunEvent, type RunEventDraft } from "../../events";
import { type ModelRequest } from "../../providers/types";
import { loadRuntimePrompts, resumeMission, runMission } from "../../server";
import { TEST_MODELS_CONFIG, scriptedProvider, testRun } from "../../testing/fakes";
import { runStudio } from "./run";
import {
  STUDIO_TEST_NOW,
  createStudioProject,
  promptKind,
  scriptedFetch,
  studioTurn,
  type StudioProjectFixture,
} from "./testing/fixtures";

const prompts = loadRuntimePrompts();

function clockFor(start = STUDIO_TEST_NOW) {
  let at = start;
  return {
    now: () => new Date(at),
    advance: (ms: number) => {
      at += ms;
    },
    get at() {
      return at;
    },
  };
}

interface Session {
  fixture: StudioProjectFixture;
  clock: ReturnType<typeof clockFor>;
  requests: ModelRequest[];
}

function common(fixture: StudioProjectFixture, clock: ReturnType<typeof clockFor>) {
  return {
    runId: fixture.runId,
    context: { audience: "public-demo" as const, classification: "public" as const },
    env: {},
    modelsConfig: TEST_MODELS_CONFIG,
    learnedRouting: null,
    studio: fixture.deps,
    now: clock.now,
    sleep: () => Promise.resolve(),
    workspaceId: "00000000-0000-4000-8000-000000000001",
  };
}

async function start(
  fixture: StudioProjectFixture,
  options: {
    killAfterUnits?: number;
    msPerCall?: number;
    clock?: ReturnType<typeof clockFor>;
  } = {},
): Promise<Session & { status: string }> {
  const clock = options.clock ?? clockFor();
  const turn = studioTurn();
  const scripted = scriptedFetch((request, index) => {
    clock.advance(options.msPerCall ?? 1_000);
    return turn(request, index);
  });
  const controller = new AbortController();
  let settled = 0;
  let dead = false;
  const emit = (draft: RunEventDraft) => {
    if (dead) return Promise.reject(new Error("worker lost"));
    fixture.append(draft, clock.at);
    if (draft.type === "studio.unit.settled") {
      settled += 1;
      if (settled === options.killAfterUnits) {
        dead = true;
        controller.abort();
      }
    }
    return Promise.resolve();
  };
  const result = await runMission({
    ...common(fixture, clock),
    missionId: "studio",
    input: fixture.input,
    fetchImpl: scripted.fetchImpl,
    emit,
    signal: controller.signal,
  });
  return { fixture, clock, requests: scripted.requests, status: result.status };
}

async function resume(session: Session, msPerCall = 1_000) {
  const turn = studioTurn();
  const scripted = scriptedFetch((request, index) => {
    session.clock.advance(msPerCall);
    return turn(request, index);
  });
  const result = await resumeMission({
    ...common(session.fixture, session.clock),
    events: [...session.fixture.events],
    fetchImpl: scripted.fetchImpl,
    emit: (draft) => {
      session.fixture.append(draft, session.clock.at);
      return Promise.resolve();
    },
  });
  return { status: result.status, requests: scripted.requests };
}

function settledIds(events: readonly RunEvent[]): string[] {
  return events.flatMap((event) =>
    event.type === "studio.unit.settled" && event.payload.kind !== "scaffold"
      ? [event.payload.unitId]
      : [],
  );
}

async function headHash(fixture: StudioProjectFixture): Promise<string | undefined> {
  return (await fixture.deps.store.headVersion(fixture.input.projectId))?.specHash;
}

describe("studio checkpoints and resume", () => {
  it("re-runs only the units that had not settled and commits the same version", async () => {
    const reference = await start(await createStudioProject());
    expect(reference.status).toBe("completed");
    const expected = await headHash(reference.fixture);
    const total = settledIds(reference.fixture.events).length;
    expect(total).toBe(7);
    expect(reference.requests).toHaveLength(total);

    for (const killAfterUnits of [1, 2, 3, 5, total]) {
      const killed = await start(await createStudioProject(), { killAfterUnits });
      expect(killed.status).toBe("failed");
      expect(killed.fixture.events.some((event) => event.type === "run.failed")).toBe(false);
      const before = settledIds(killed.fixture.events);
      expect(before).toHaveLength(killAfterUnits);
      const resumed = await resume(killed);
      expect(resumed.status, `kill after ${String(killAfterUnits)}`).toBe("completed");
      expect(resumed.requests).toHaveLength(total - killAfterUnits);
      const after = settledIds(killed.fixture.events);
      expect(new Set(after).size).toBe(after.length);
      expect(after).toHaveLength(total);
      expect(await headHash(killed.fixture)).toBe(expected);
      const versions = await killed.fixture.deps.store.listVersions(killed.fixture.input.projectId);
      expect(versions.map((version) => version.number)).toEqual([0, 1]);
    }
  });
});

describe("studio slices", () => {
  it("yields at the slice budget with no terminal event and finishes on the next invocation", async () => {
    const first = await start(await createStudioProject(), { msPerCall: 70_000 });
    expect(first.status).toBe("yielded");
    const events = first.fixture.events;
    expect(endedWithYield(events)).toBe(true);
    expect(
      events.some((event) => event.type === "run.completed" || event.type === "run.failed"),
    ).toBe(false);
    expect(events.filter((event) => event.type === "studio.version.committed")).toHaveLength(1);
    const project = await first.fixture.deps.store.getProject(first.fixture.input.projectId);
    expect(project?.activeRunId).toBe(first.fixture.runId);
    const kept = settledIds(events).length;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(7);

    const second = await resume(first, 10_000);
    expect(second.status).toBe("completed");
    expect(second.requests).toHaveLength(7 - kept);
    expect(events.filter(isYieldMarker)).toHaveLength(1);
    expect(events.at(-1)?.type).toBe("run.completed");
    const versions = await first.fixture.deps.store.listVersions(first.fixture.input.projectId);
    expect(versions.map((version) => version.number)).toEqual([0, 1]);
    expect(
      (await first.fixture.deps.store.getProject(first.fixture.input.projectId))?.activeRunId,
    ).toBeNull();
  });

  it.each([
    ["after six yields", 6, 60_000],
    ["more than 30 minutes after the last event", 1, STUDIO_BUDGETS.finalSliceAfterIdleMs + 1],
  ])("makes no model call and commits a labelled version %s", async (_label, yields, idleMs) => {
    const fixture = await createStudioProject();
    for (let index = 0; index < yields; index += 1)
      fixture.append(
        yieldMarkerDraft(fixture.runId, { settled: 0, remaining: 7, elapsedMs: 240_000 }),
      );
    const last = fixture.events.at(-1);
    const startAt = Date.parse(last?.at ?? "") + idleMs;
    const provider = scriptedProvider("fake", studioTurn());
    const run = testRun({ provider, clock: () => startAt });
    const status = await runStudio({
      ctx: { ...run.ctx, runId: fixture.runId },
      input: fixture.input,
      studio: fixture.deps,
      prompts,
      priorEvents: fixture.events,
    });
    expect(status).toBe("completed");
    expect(provider.requests).toHaveLength(0);
    const committed = run.events.find((event) => event.type === "studio.version.committed");
    expect(committed?.type === "studio.version.committed" && committed.payload).toMatchObject({
      number: 1,
      mode: "fallback",
    });
    const units = run.events.flatMap((event) =>
      event.type === "studio.unit.settled" ? [event.payload] : [],
    );
    expect(
      units.every((unit) => unit.source === "default" && unit.failures.includes("deadline")),
    ).toBe(true);
    expect(run.events.some(isYieldMarker)).toBe(false);
  });

  it("never yields in the middle of a unit and asks no model after the marker", async () => {
    const first = await start(await createStudioProject(), { msPerCall: 70_000 });
    const marker = first.fixture.events.findIndex(isYieldMarker);
    const asked = first.requests.length;
    expect(first.fixture.events.slice(marker + 1)).toHaveLength(0);
    expect(asked).toBe(settledIds(first.fixture.events).length);
    expect(first.requests.every((request) => promptKind(request) !== "other")).toBe(true);
  });
});
