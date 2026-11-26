import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { yieldMarkerDraft } from "@delegate/runtime";
import type { FindInstallation } from "@delegate/runtime/server";
import { STACKBLITZ_RUN_URL, type StudioMissionDeps } from "@delegate/studio";
import { createFakeStudioDeps } from "@delegate/studio/testing";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { STUDIO_FORK_REFUSAL } from "@/lib/m2-contract";
import { buildContentSecurityPolicy } from "@/lib/security-headers";
import { proxy } from "@/proxy";

import { handleForkRun } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { reviveOrSweep } from "../durable";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { getRunRecord, isStale, readAllEvents } from "../runs";
import { studioClientAddress, studioSession } from "./http";
import { createStudioRun, scheduleStudioRun, startStudioRun } from "./start-run";
import { studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

const build = {
  missionId: "studio" as const,
  input: {
    mode: "create" as const,
    projectId: PROJECT,
    scaffoldVersionId: VERSION,
    brief: "A habit tracker",
  },
};
const ship = {
  missionId: "studio-ship" as const,
  input: { target: "share" as const, projectId: PROJECT, versionId: VERSION, expiresInDays: 7 },
};

async function session() {
  const studio = await studioSession(
    studioTestRequest("/api/studio/projects", { method: "POST" }),
    studioTestDeps(app),
    { write: true },
  );
  if (studio instanceof Response) throw new Error("expected a session");
  return studio;
}

const completes: MissionRunner = () => Promise.resolve({ status: "completed" });

describe("starting a studio run", () => {
  it("creates the run row first and schedules nothing until asked, so a version can name the run", async () => {
    const wired = studioTestDeps(app, completes);
    const studio = await session();
    const created = await createStudioRun(studio.app, studio.session, build, wired);
    if (!created.ok) throw new Error("expected a run record");
    expect(wired.tasks).toHaveLength(0);
    const record = await getRunRecord(studio.app, studio.session.userId, created.run.ctx.runId);
    expect(record).toMatchObject({ mission: "studio", workspaceId: studio.session.workspaceId });
    await scheduleStudioRun(studio.app, created.run, wired);
    expect(wired.tasks).toHaveLength(1);
  });

  it("is not rationed by the in-memory guest limiter that other missions share", async () => {
    const wired = studioTestDeps(app, completes);
    const studio = await session();
    for (let index = 0; index < 8; index += 1)
      expect((await startStudioRun(studio, build, wired)).ok, String(index)).toBe(true);
    expect(wired.guestLimiter.take(studio.session.userId).ok).toBe(true);
  });

  it("links an Autopilot child to its parent and reports back when it settles", async () => {
    const wired = studioTestDeps(app, completes);
    const studio = await session();
    const parent = await createStudioRun(studio.app, studio.session, build, wired);
    if (!parent.ok) throw new Error("expected a parent record");
    const child = await createStudioRun(studio.app, studio.session, build, wired, {
      parent: { runId: parent.run.ctx.runId, nodeId: "build" },
    });
    if (!child.ok) throw new Error("expected a child record");
    const [created] = await readAllEvents(studio.app, studio.session.userId, child.run.ctx.runId);
    expect(created).toMatchObject({
      type: "run.created",
      payload: { autopilot: { parentRunId: parent.run.ctx.runId, nodeId: "build" } },
    });
    let settled = 0;
    await scheduleStudioRun(studio.app, child.run, wired, {
      onSettled: () => {
        settled += 1;
        return Promise.resolve();
      },
    });
    await Promise.all(wired.tasks.map((task) => task()));
    expect(settled).toBe(1);
  });
});

describe("a studio-ship run across invocations", () => {
  it("has an approval waiter and an installation finder on the first start and after a resume", async () => {
    const seen: MissionRunArgs[] = [];
    const missionDeps: StudioMissionDeps = createFakeStudioDeps({ githubLogin: "octocat" });
    const waits: MissionRunner = async (args) => {
      seen.push(args);
      const marker = yieldMarkerDraft(args.runId, { settled: 1, remaining: 2, elapsedMs: 1_000 });
      if (marker.type !== "policy.decided") throw new Error("unexpected marker");
      await args.emit({ type: marker.type, payload: marker.payload });
      return { status: "yielded" };
    };
    const finder: FindInstallation = () => Promise.resolve(null);
    const wired = studioTestDeps(app, waits, {
      studio: () => Promise.resolve(missionDeps),
      shipInstallations: () => finder,
    });
    const studio = await session();
    const started = await startStudioRun(studio, ship, wired);
    if (!started.ok) throw new Error("expected the run to start");
    await Promise.all(wired.tasks.splice(0).map((task) => task()));

    const record = await getRunRecord(studio.app, studio.session.userId, started.runId);
    if (record === null) throw new Error("expected the run record");
    await reviveOrSweep(studio.app, studio.session.userId, record, {
      ...wired,
      now: () => new Date(Date.now() + 120_000),
    });
    await Promise.all(wired.tasks.splice(0).map((task) => task()));

    expect(seen).toHaveLength(2);
    for (const args of seen) {
      expect(args.missionId).toBe("studio-ship");
      expect(args.awaitStudioShipApproval).toBeTypeOf("function");
      expect(args.findInstallation).toBe(finder);
      expect(args.studio?.connectedGithubLogin).toBe("octocat");
    }
    expect(seen[1]?.resumeFrom?.length).toBeGreaterThan(0);
  });

  it("waits for a human as long as a Ship-a-PR approval does before it counts as stale", () => {
    const base = new Date("2026-11-25T10:00:00Z");
    const record = {
      createdAt: base,
      lastEventAt: new Date(base.getTime() + 1_000),
      lastEventType: "studio.ship.requested",
    } as Parameters<typeof isStale>[0];
    expect(isStale(record, new Date(base.getTime() + 8 * 60_000))).toBe(false);
    expect(
      isStale(
        { ...record, lastEventType: "studio.unit.settled" },
        new Date(base.getTime() + 8 * 60_000),
      ),
    ).toBe(true);
  });
});

describe("forking a studio run", () => {
  it("is refused for builds and for ship runs, with the way that does work", async () => {
    const wired = studioTestDeps(app, completes);
    const studio = await session();
    for (const request of [build, ship]) {
      const created = await createStudioRun(studio.app, studio.session, request, wired);
      if (!created.ok) throw new Error("expected a run record");
      const response = await handleForkRun(
        studioTestRequest(`/api/runs/${created.run.ctx.runId}/fork`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: String(studio.headers["Set-Cookie"]).split(";")[0] ?? "",
          },
          body: JSON.stringify({ stepId: "deliver" }),
        }),
        created.run.ctx.runId,
        wired,
      );
      expect(response.status, request.missionId).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: "invalid_request", message: STUDIO_FORK_REFUSAL },
      });
    }
    expect(wired.tasks).toHaveLength(0);
  });
});

describe("page policy for the Studio surface", () => {
  const directive = (policy: string | null, name: string) =>
    (policy ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name} `));
  const pagePolicy = (path: string) =>
    proxy(new NextRequest(`http://localhost${path}`)).headers.get("Content-Security-Policy");

  it("lets a form leave for StackBlitz from the workbench and from nowhere else", () => {
    expect(directive(pagePolicy(`/studio/${PROJECT}`), "form-action")).toBe(
      `form-action 'self' ${STACKBLITZ_RUN_URL}`,
    );
    for (const path of [
      "/",
      "/studio",
      `/studio/${PROJECT}/extra`,
      "/studio/not-a-project-id",
      `/runs/${PROJECT}`,
      `/s/${"A".repeat(22)}`,
      `/embed/${PROJECT}`,
      `/x/studio/${PROJECT}`,
    ])
      expect(directive(pagePolicy(path), "form-action"), path).toBe("form-action 'self'");
    expect(STACKBLITZ_RUN_URL).toBe("https://stackblitz.com/run");
  });

  it("pins frames to our own origin, so a preview frame cannot be navigated elsewhere", () => {
    for (const options of [{}, { frameable: true }, { handOff: true }])
      expect(
        directive(
          buildContentSecurityPolicy({ nonce: "bm9uY2U=", isDev: false, ...options }),
          "frame-src",
        ),
      ).toBe("frame-src 'self'");
  });
});

describe("addresses in Studio handlers", () => {
  const request = (forwarded: string) =>
    new Request("http://localhost/api/studio/projects", {
      headers: { "x-forwarded-for": forwarded },
    });

  it("turns a client address into a quota subject one subscriber cannot multiply", () => {
    expect(studioClientAddress(request("2001:db8:1:2:aaaa:bbbb:cccc:dddd, 10.0.0.1"))).toBe(
      "2001:db8:1:2::/64",
    );
    expect(studioClientAddress(request("::ffff:203.0.113.9"))).toBe("203.0.113.9");
    expect(studioClientAddress(new Request("http://localhost/x"))).toBe("unknown");
  });

  it("is the only way a Studio handler reads an address: none calls clientIp itself", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const files = (directory: string): string[] =>
      readdirSync(`${root}${directory}`, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(`${directory}/${entry.name}`)
          : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
            ? [`${directory}/${entry.name}`]
            : [],
      );
    const handlers = [...files("server/studio"), ...files("app/api/studio"), ...files("app/s")];
    expect(handlers.length).toBeGreaterThan(15);
    const offenders = handlers.filter(
      (file) =>
        file !== "server/studio/http.ts" &&
        /\bclientIp\b|x-forwarded-for|x-real-ip/.test(readFileSync(`${root}${file}`, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
