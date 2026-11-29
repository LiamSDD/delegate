import { randomUUID } from "node:crypto";

import { createDbCodeProjectStore } from "@delegate/db/studio-code";
import { yieldMarkerDraft } from "@delegate/runtime";
import { runMission, resumeMission } from "@delegate/runtime/server";
import {
  ChangeStartedSchema,
  DatasetUploadedSchema,
  DraftPreviewSchema,
  decodeDatasetTable,
  ProjectListSchema,
  ProjectStartedSchema,
  ProjectViewSchema,
  rehomeSpec,
  STUDIO_COPY,
  STUDIO_RETENTION,
  StudioApiErrorSchema,
  VerificationReportSchema,
  VersionFilesSchema,
  VersionViewSchema,
  type ProjectStarted,
  type ProjectView,
  type StudioMissionDeps,
} from "@delegate/studio";
import { specHash } from "@delegate/studio/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { RESUME_POLICY_ID } from "@/lib/runs/resume";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { createRuntimeRunner } from "../runtime-runner";
import { appendEvent, createRunRecord, getRunRecord, listRuns, readAllEvents } from "../runs";
import { resolveGuest, signSession, type GuestSession } from "../session";
import { studioMissionDeps } from "./deps";
import {
  handleBranchProject,
  handleBrowserProbe,
  handleCreateChange,
  handleCreateProject,
  handleGetProject,
  handleGetVersion,
  handleListProjects,
  handleMoveHead,
  handleRunDraft,
  handleUploadDataset,
  handleVersionFiles,
} from "./projects-api";
import { previewContentOutcome } from "./preview-api";
import { studioStore } from "./store";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  STUDIO_TEST_SECRET,
  studioTestDeps,
} from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

interface Guest {
  session: GuestSession;
  cookie: string;
}

async function guest(): Promise<Guest> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  return { session, cookie: `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}` };
}

let address = 10;

function nextAddress(): string {
  address += 1;
  return `198.51.100.${String(address)}`;
}

interface CallOptions {
  method?: string;
  body?: unknown;
  raw?: BodyInit;
  origin?: string | null;
  address?: string;
  headers?: Record<string, string>;
}

function call(route: string, owner: Guest, init: CallOptions = {}): Request {
  const hasBody = init.body !== undefined || init.raw !== undefined;
  return new Request(`${STUDIO_TEST_ORIGIN}${route}`, {
    method: init.method ?? (hasBody ? "POST" : "GET"),
    headers: {
      host: "localhost:3000",
      cookie: owner.cookie,
      "x-forwarded-for": init.address ?? "198.51.100.7",
      ...(init.origin === null ? {} : { origin: init.origin ?? STUDIO_TEST_ORIGIN }),
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
    ...(init.raw !== undefined
      ? { body: init.raw }
      : init.body === undefined
        ? {}
        : { body: JSON.stringify(init.body) }),
  });
}

interface Recorder {
  runner: MissionRunner;
  calls: MissionRunArgs[];
}

function recordingRunner(status: "completed" | "yielded" = "completed"): Recorder {
  const calls: MissionRunArgs[] = [];
  return {
    calls,
    runner: async (args) => {
      calls.push(args);
      if (status === "yielded") {
        const marker = yieldMarkerDraft(args.runId, {
          settled: 1,
          remaining: 3,
          elapsedMs: 240_000,
        });
        if (marker.type !== "policy.decided") throw new Error("unexpected marker");
        await args.emit({ type: marker.type, payload: marker.payload });
      }
      return { status };
    },
  };
}

interface ModelCalls {
  fetch: typeof fetch;
  urls: string[];
}

function noModels(): ModelCalls {
  const urls: string[] = [];
  return {
    urls,
    fetch: (input) => {
      urls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      return Promise.reject(new TypeError("fetch failed: models are switched off in this test"));
    },
  };
}

function realRunner(models: ModelCalls): MissionRunner {
  return createRuntimeRunner({
    env: {},
    runMission: (options) => runMission({ ...options, fetchImpl: models.fetch }),
    resumeMission: (options) => resumeMission({ ...options, fetchImpl: models.fetch }),
  });
}

type Wrap = (parts: StudioMissionDeps) => StudioMissionDeps;

function apiDeps(
  runner: MissionRunner | null,
  wrap: Wrap = (parts) => parts,
  overrides: Partial<ApiDeps> = {},
): ApiDeps & { tasks: (() => Promise<void>)[] } {
  return studioTestDeps(app, runner, {
    studio: async (target, ctx) => {
      const parts = await studioMissionDeps(target, ctx, STUDIO_ON);
      return parts === undefined ? undefined : wrap(parts);
    },
    ...overrides,
  });
}

async function drain(deps: { tasks: (() => Promise<void>)[] }): Promise<void> {
  while (deps.tasks.length > 0) await deps.tasks.shift()?.();
}

async function errorOf(response: Response) {
  return StudioApiErrorSchema.parse(await response.json()).error;
}

const LANDING = "A landing page for Paws on the Aire, my dog-walking business in Leeds";

async function create(
  owner: Guest,
  deps: ApiDeps,
  body: Record<string, unknown> = { brief: LANDING },
  options: CallOptions = {},
): Promise<{ response: Response; started?: ProjectStarted }> {
  const response = await handleCreateProject(
    call("/api/studio/projects", owner, { body, address: nextAddress(), ...options }),
    deps,
    STUDIO_ON,
  );
  if (response.status !== 201) return { response };
  return { response, started: ProjectStartedSchema.parse(await response.json()) };
}

async function created(owner: Guest, deps: ApiDeps, body?: Record<string, unknown>) {
  const result = await create(owner, deps, body);
  if (result.started === undefined)
    throw new Error(`create failed: ${JSON.stringify(await result.response.json())}`);
  return result.started;
}

async function finishRun(owner: Guest, runId: string): Promise<void> {
  await appendEvent(
    app,
    { runId, workspaceId: owner.session.workspaceId, userId: owner.session.userId },
    { type: "run.failed", payload: { error: { code: "test", message: "Stopped by the test" } } },
  );
}

async function view(owner: Guest, projectId: string, deps: ApiDeps): Promise<ProjectView> {
  const response = await handleGetProject(
    call(`/api/studio/projects/${projectId}`, owner),
    projectId,
    deps,
    STUDIO_ON,
  );
  expect(response.status).toBe(200);
  return ProjectViewSchema.parse(await response.json());
}

describe("projects API while Studio is off", () => {
  it("answers 404 not_available on every handler and creates nothing", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const id = randomUUID();
    const responses = [
      await handleListProjects(call("/api/studio/projects", owner), deps, STUDIO_OFF),
      await handleCreateProject(
        call("/api/studio/projects", owner, { body: { brief: LANDING } }),
        deps,
        STUDIO_OFF,
      ),
      await handleGetProject(call(`/api/studio/projects/${id}`, owner), id, deps, STUDIO_OFF),
      await handleCreateChange(
        call(`/api/studio/projects/${id}/changes`, owner, { body: {} }),
        id,
        deps,
        STUDIO_OFF,
      ),
      await handleBranchProject(
        call(`/api/studio/projects/${id}/branch`, owner, { body: {} }),
        id,
        deps,
        STUDIO_OFF,
      ),
      await handleUploadDataset(
        call(`/api/studio/projects/${id}/datasets`, owner, { body: {} }),
        id,
        deps,
        STUDIO_OFF,
      ),
      await handleGetVersion(
        call(`/api/studio/projects/${id}/versions/${id}`, owner),
        id,
        id,
        deps,
        STUDIO_OFF,
      ),
      await handleBrowserProbe(
        call(`/api/studio/projects/${id}/versions/${id}/probe`, owner, { body: {} }),
        id,
        id,
        deps,
        STUDIO_OFF,
      ),
    ];
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect((await errorOf(response)).code).toBe("not_available");
    }
    expect(await studioStore(app, owner.session).listProjects(10)).toEqual([]);
  });
});

describe("POST /api/studio/projects", () => {
  it("answers version 0 and a preview bundle before any model call, then schedules the build from it", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const deps = apiDeps(recorder.runner);
    const startedAt = performance.now();
    const { response, started } = await create(owner, deps);
    const elapsedMs = performance.now() - startedAt;
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    if (started === undefined) throw new Error("expected a started project");
    expect(recorder.calls).toHaveLength(0);
    expect(elapsedMs).toBeLessThan(5_000);
    expect(started.view.head).toMatchObject({
      id: started.scaffoldVersionId,
      number: 0,
      status: "scaffold",
    });
    expect(started.view.preview).toMatchObject({
      projectId: started.projectId,
      versionId: started.scaffoldVersionId,
      outputHash: started.view.head?.outputHash,
    });
    expect(started.view.preview?.basePath).toBe(
      `/api/studio/preview/${started.view.preview?.token ?? ""}/`,
    );
    expect(started.view.activeRun).toEqual({ runId: started.runId, status: "planning" });
    expect(started.view.allowance).toMatchObject({
      tier: "guest",
      projects: { used: 1, limit: 3 },
      canPublish: false,
    });

    const events = await readAllEvents(app, owner.session.userId, started.runId);
    expect(events.map((event) => event.type)).toEqual([
      "run.created",
      "studio.unit.settled",
      "studio.version.committed",
    ]);
    expect(events[1]?.payload).toMatchObject({ kind: "scaffold", source: "default" });
    expect(events[2]?.payload).toMatchObject({ versionId: started.scaffoldVersionId, number: 0 });

    expect(deps.tasks).toHaveLength(1);
    await drain(deps);
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]).toMatchObject({
      missionId: "studio",
      input: {
        mode: "create",
        projectId: started.projectId,
        scaffoldVersionId: started.scaffoldVersionId,
      },
    });
    expect(recorder.calls[0]?.studio).toBeDefined();
  });

  it("finishes a build with the scaffold, labelled, when every model is unavailable", async () => {
    const owner = await guest();
    const models = noModels();
    const deps = apiDeps(realRunner(models));
    const started = await created(owner, deps);
    await drain(deps);
    const record = await getRunRecord(app, owner.session.userId, started.runId);
    expect(record?.status).toBe("completed");
    const after = await view(owner, started.projectId, deps);
    expect(after.activeRun).toBeNull();
    expect(after.head).toMatchObject({
      number: 1,
      parentVersionId: started.scaffoldVersionId,
      mode: "fallback",
    });
    expect(models.urls.length).toBeGreaterThan(0);
  }, 120_000);

  it("answers a fourth project for an anonymous guest with 409 limit_reached and the count", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    for (let index = 0; index < STUDIO_RETENTION.guest.projects; index += 1)
      await created(owner, deps);
    const { response } = await create(owner, deps);
    expect(response.status).toBe(409);
    const error = await errorOf(response);
    expect(error.code).toBe("limit_reached");
    expect(error.message).toContain("3 of 3 projects");
  });

  it("refuses a body that carries a content pack, and a fromRunId of another workspace gets no facts", async () => {
    const owner = await guest();
    const other = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const forged = await create(owner, deps, {
      brief: LANDING,
      content: {
        facts: [{ id: "f1", text: "We are the best in Leeds", sourceUrl: "https://evil.example/" }],
      },
    });
    expect(forged.response.status).toBe(400);
    expect((await errorOf(forged.response)).code).toBe("invalid_request");

    const { runId } = await createRunRecord(app, other.session, {
      missionId: "custom-goal",
      input: { goal: "Grow Paws" },
      execution: "live",
    });
    const foreign = await create(owner, deps, { brief: LANDING, fromRunId: runId });
    expect(foreign.response.status).toBe(400);
    expect(await studioStore(app, owner.session).listProjects(10)).toEqual([]);
  });

  it("rebuilds a content pack on the server from a finished run of the same workspace", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const deps = apiDeps(recorder.runner);
    const { runId } = await createRunRecord(app, owner.session, {
      missionId: "custom-goal",
      input: { goal: "Grow Paws" },
      execution: "live",
    });
    const ctx = { runId, workspaceId: owner.session.workspaceId, userId: owner.session.userId };
    const at = "2026-11-25T10:00:00.000Z";
    await appendEvent(app, ctx, {
      type: "artifact.created",
      payload: {
        artifactId: "brief",
        kind: "goal-brief",
        title: "Goal brief",
        version: 1,
        content: {
          missionId: "custom-goal",
          status: "complete",
          goal: "Grow Paws",
          objective: "More bookings",
          company: null,
          sources: [
            {
              sourceId: "S1",
              url: "https://paws.example/",
              title: "Paws",
              fetchedAt: at,
              kind: "company_site",
              quotes: [],
            },
          ],
          sourceMix: { company_site: 1 },
          rankFormula: "impact ÷ effort",
          generatedAt: at,
          promptVersions: [],
          workstreams: [
            { name: "Offer", findings: [{ text: "Group walks cost £14.", citations: ["S1"] }] },
          ],
          actions: [],
          risks: [],
          openQuestions: [],
        },
      },
    });
    const unfinished = await create(owner, deps, { brief: LANDING, fromRunId: runId });
    expect(unfinished.response.status).toBe(400);
    await appendEvent(app, ctx, { type: "run.completed", payload: { summary: "Brief done." } });
    const started = await created(owner, deps, { brief: LANDING, fromRunId: runId });
    const [first] = await readAllEvents(app, owner.session.userId, started.runId);
    expect(first?.payload).toMatchObject({
      input: {
        content: {
          fromRunId: runId,
          facts: [{ id: "f1", text: "Group walks cost £14.", sourceUrl: "https://paws.example/" }],
        },
      },
    });
  });

  it("parses a CSV before anything is written and stores it as a typed table", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const broken = await create(owner, deps, {
      brief: "A dashboard of my dog walks",
      csv: { name: "walks.csv", text: 'Day,Walks\nMon,"4\n' },
    });
    expect(broken.response.status).toBe(400);
    expect((await errorOf(broken.response)).issues).toEqual([STUDIO_COPY.datasetRules]);
    expect(await studioStore(app, owner.session).listProjects(10)).toEqual([]);

    const started = await created(owner, deps, {
      brief: "A dashboard of my dog walks",
      csv: { name: "walks.csv", text: "Day,Walks\nMon,4\nTue,6\n" },
    });
    const store = studioStore(app, owner.session);
    const head = await store.headVersion(started.projectId);
    const dataset = head?.spec.datasets[0];
    expect(dataset).toMatchObject({ name: "walks.csv", rows: 2 });
    const bytes = await store.getBlob(started.projectId, dataset?.blobSha256 ?? "");
    expect(decodeDatasetTable(bytes ?? new Uint8Array())?.rows).toEqual([
      ["Mon", 4],
      ["Tue", 6],
    ]);
  });
});

describe("a failure after the project row", () => {
  const breakers: readonly (readonly [string, Wrap, boolean])[] = [
    [
      "a refused claim",
      (parts) => ({
        ...parts,
        store: {
          ...parts.store,
          claimRun: () => Promise.resolve({ ok: false, refusal: "run_active" }),
        },
      }),
      true,
    ],
    [
      "a refused dataset",
      (parts) => ({
        ...parts,
        store: {
          ...parts.store,
          putBlob: () => Promise.resolve({ ok: false, refusal: "storage_full" }),
        },
      }),
      true,
    ],
    [
      "a failing scaffold",
      (parts) => ({
        ...parts,
        scaffolder: {
          ...parts.scaffolder,
          scaffold: () => {
            throw new Error("scaffold exploded");
          },
        },
      }),
      true,
    ],
    [
      "a compile that fails",
      (parts) => ({
        ...parts,
        compiler: { ...parts.compiler, compile: () => ({ ok: false, issues: [] }) },
      }),
      true,
    ],
    [
      "a refused version",
      (parts) => ({
        ...parts,
        store: {
          ...parts.store,
          commitVersion: () => Promise.resolve({ ok: false, refusal: "storage_full" }),
        },
      }),
      true,
    ],
  ];

  it.each(breakers)("%s leaves no active project and no open run", async (_name, wrap, hasRun) => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner, wrap);
    const { response } = await create(owner, deps, {
      brief: "A dashboard of my dog walks",
      csv: { name: "walks.csv", text: "Day,Walks\nMon,4\n" },
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    const store = studioStore(app, owner.session);
    const projects = await store.listProjects(10);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.status).toBe("archived");
    expect(deps.tasks).toHaveLength(0);
    const runs = await listRuns(app, owner.session, 10);
    expect(runs).toHaveLength(hasRun ? 1 : 0);
    for (const run of runs) expect(run.status).toBe("failed");
  });

  it("a runner that is not live archives the project before any run exists", async () => {
    const owner = await guest();
    const deps = apiDeps(null);
    const { response } = await create(owner, deps);
    expect(response.status).toBe(503);
    const projects = await studioStore(app, owner.session).listProjects(10);
    expect(projects.map((project) => project.status)).toEqual(["archived"]);
    const runs = await listRuns(app, owner.session, 10);
    expect(runs).toEqual([]);
  });
});

describe("tenant isolation and origins", () => {
  it("answers another guest's project with 404 not_found on every handler", async () => {
    const owner = await guest();
    const stranger = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const id = started.projectId;
    const versionId = started.scaffoldVersionId;
    const outputHash = started.view.head?.outputHash ?? "";
    const responses = [
      await handleGetProject(call(`/api/studio/projects/${id}`, stranger), id, deps, STUDIO_ON),
      await handleCreateChange(
        call(`/api/studio/projects/${id}/changes`, stranger, {
          body: { parentVersionId: versionId, request: "Make it blue" },
        }),
        id,
        deps,
        STUDIO_ON,
      ),
      await handleBranchProject(
        call(`/api/studio/projects/${id}/branch`, stranger, { body: { versionId } }),
        id,
        deps,
        STUDIO_ON,
      ),
      await handleUploadDataset(
        call(`/api/studio/projects/${id}/datasets`, stranger, {
          body: { name: "a.csv", text: "a\n1\n" },
        }),
        id,
        deps,
        STUDIO_ON,
      ),
      await handleGetVersion(
        call(`/api/studio/projects/${id}/versions/${versionId}`, stranger),
        id,
        versionId,
        deps,
        STUDIO_ON,
      ),
      await handleBrowserProbe(
        call(`/api/studio/projects/${id}/versions/${versionId}/probe`, stranger, {
          body: {
            outputHash,
            width: 390,
            consoleErrors: 0,
            overflowing: false,
            readyMs: 100,
            interactions: [],
          },
        }),
        id,
        versionId,
        deps,
        STUDIO_ON,
      ),
    ];
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect((await errorOf(response)).code).toBe("not_found");
    }
    const list = ProjectListSchema.parse(
      await (
        await handleListProjects(call("/api/studio/projects", stranger), deps, STUDIO_ON)
      ).json(),
    );
    expect(list.projects).toEqual([]);
  });

  it("refuses cross-origin and Origin: null writes with 403", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const id = started.projectId;
    for (const origin of ["https://evil.example", "null", null]) {
      const options = { origin, body: { brief: LANDING } };
      const writes = [
        await handleCreateProject(call("/api/studio/projects", owner, options), deps, STUDIO_ON),
        await handleCreateChange(
          call(`/api/studio/projects/${id}/changes`, owner, options),
          id,
          deps,
          STUDIO_ON,
        ),
        await handleBranchProject(
          call(`/api/studio/projects/${id}/branch`, owner, options),
          id,
          deps,
          STUDIO_ON,
        ),
        await handleUploadDataset(
          call(`/api/studio/projects/${id}/datasets`, owner, options),
          id,
          deps,
          STUDIO_ON,
        ),
        await handleBrowserProbe(
          call(`/api/studio/projects/${id}/versions/${id}/probe`, owner, options),
          id,
          id,
          deps,
          STUDIO_ON,
        ),
      ];
      for (const response of writes) {
        expect(response.status, String(origin)).toBe(403);
        expect((await errorOf(response)).code).toBe("forbidden_origin");
      }
    }
    expect((await studioStore(app, owner.session).listProjects(10)).length).toBe(1);
  });
});

describe("changes", () => {
  it("answers a change while a run is active with 409 run_active, and a stale parent with 400", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const change = (body: unknown) =>
      handleCreateChange(
        call(`/api/studio/projects/${started.projectId}/changes`, owner, { body }),
        started.projectId,
        deps,
        STUDIO_ON,
      );
    const busy = await change({
      parentVersionId: started.scaffoldVersionId,
      request: "Make it blue",
    });
    expect(busy.status).toBe(409);
    expect((await errorOf(busy)).code).toBe("run_active");
    await finishRun(owner, started.runId);
    const stale = await change({ parentVersionId: randomUUID(), request: "Make it blue" });
    expect(stale.status).toBe(400);
    expect((await errorOf(stale)).message).toContain("Reload to see the latest version");
    const both = await change({
      parentVersionId: started.scaffoldVersionId,
      request: "x",
      restoreVersionId: started.scaffoldVersionId,
    });
    expect(both.status).toBe(400);
    const restoreHead = await change({
      parentVersionId: started.scaffoldVersionId,
      restoreVersionId: started.scaffoldVersionId,
    });
    expect(restoreHead.status).toBe(409);
    expect((await errorOf(restoreHead)).code).toBe("unchanged");
    const ok = await change({
      parentVersionId: started.scaffoldVersionId,
      request: "Make it blue",
    });
    expect(ok.status).toBe(202);
    expect(ChangeStartedSchema.parse(await ok.json()).projectId).toBe(started.projectId);
  });

  it("lets a guest make far more than five direct edits in an hour, until the version cap answers", async () => {
    const owner = await guest();
    const models = noModels();
    const deps = apiDeps(realRunner(models));
    const started = await created(owner, deps, { brief: LANDING });
    deps.tasks.splice(0);
    await finishRun(owner, started.runId);
    let parent = started.scaffoldVersionId;
    const answers: number[] = [];
    let refusal: { code: string; message: string } | undefined;
    for (let index = 1; index <= 30; index += 1) {
      const response = await handleCreateChange(
        call(`/api/studio/projects/${started.projectId}/changes`, owner, {
          body: {
            parentVersionId: parent,
            ops: [{ op: "set_meta", name: `Paws on the Aire ${String(index)}` }],
          },
        }),
        started.projectId,
        deps,
        STUDIO_ON,
      );
      answers.push(response.status);
      if (response.status !== 202) {
        refusal = await errorOf(response);
        break;
      }
      await drain(deps);
      const head = (await studioStore(app, owner.session).getProject(started.projectId))
        ?.headVersionId;
      if (head === null || head === undefined) throw new Error("no head");
      parent = head;
    }
    const accepted = answers.filter((status) => status === 202).length;
    expect(accepted).toBeGreaterThan(5);
    expect(accepted).toBe(STUDIO_RETENTION.guest.versionsPerProject - 1);
    expect(refusal).toEqual({ code: "limit_reached", message: STUDIO_COPY.versionLimit });
    expect(models.urls).toEqual([]);
    const versions = await studioStore(app, owner.session).listVersions(started.projectId);
    expect(versions).toHaveLength(STUDIO_RETENTION.guest.versionsPerProject);
    expect(versions.at(-1)?.label).toBe("Direct edits (1 change)");
  }, 240_000);
});

describe("the thread's own words, undo and redo, and the live draft", () => {
  async function change(owner: Guest, deps: ApiDeps, projectId: string, body: unknown) {
    const response = await handleCreateChange(
      call(`/api/studio/projects/${projectId}/changes`, owner, { body }),
      projectId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(202);
    return ChangeStartedSchema.parse(await response.json()).runId;
  }

  async function move(owner: Guest, deps: ApiDeps, projectId: string, body: unknown) {
    return handleMoveHead(
      call(`/api/studio/projects/${projectId}/head`, owner, { body }),
      projectId,
      deps,
      STUDIO_ON,
    );
  }

  it("answers every version with the request that made it, from the run's own input", async () => {
    const owner = await guest();
    const deps = apiDeps(realRunner(noModels()));
    const started = await created(owner, deps, { brief: LANDING });
    expect(started.view.requests).toContainEqual({
      runId: started.runId,
      kind: "create",
      text: LANDING,
    });
    await drain(deps);
    const built = await view(owner, started.projectId, deps);
    const head = built.head;
    if (head === null) throw new Error("no head");
    const editRun = await change(owner, deps, started.projectId, {
      parentVersionId: head.id,
      ops: [{ op: "set_meta", name: "Paws on the Aire, Leeds" }],
    });
    await drain(deps);
    const edited = await view(owner, started.projectId, deps);
    const restoreRun = await change(owner, deps, started.projectId, {
      parentVersionId: edited.head?.id,
      restoreVersionId: started.scaffoldVersionId,
    });
    await drain(deps);
    const read = await view(owner, started.projectId, deps);
    expect(read.requests).toEqual(
      expect.arrayContaining([
        { runId: started.runId, kind: "create", text: LANDING },
        { runId: editRun, kind: "edit", edits: 1 },
        { runId: restoreRun, kind: "restore", fromVersionId: started.scaffoldVersionId },
      ]),
    );
  }, 120_000);

  it("moves the head back and forward without spending a version, and refuses stale moves", async () => {
    const owner = await guest();
    const deps = apiDeps(realRunner(noModels()));
    const started = await created(owner, deps, { brief: LANDING });
    await drain(deps);
    const before = await view(owner, started.projectId, deps);
    const head = before.head;
    const parentId = head?.parentVersionId ?? null;
    if (head === null || parentId === null) throw new Error("no built head");
    const back = await move(owner, deps, started.projectId, {
      versionId: parentId,
      expectedHeadId: head.id,
    });
    expect(back.status).toBe(200);
    const undone = ProjectViewSchema.parse(await back.json());
    expect(undone.head?.id).toBe(parentId);
    expect(undone.versions).toHaveLength(before.versions.length);
    expect(undone.project.versions).toBe(before.project.versions);
    const stale = await move(owner, deps, started.projectId, {
      versionId: parentId,
      expectedHeadId: head.id,
    });
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).message).toContain("Reload to see the latest version");
    const foreign = await move(owner, deps, started.projectId, {
      versionId: randomUUID(),
      expectedHeadId: parentId,
    });
    expect(foreign.status).toBe(404);
    const forward = await move(owner, deps, started.projectId, {
      versionId: head.id,
      expectedHeadId: parentId,
    });
    expect(forward.status).toBe(200);
    expect(ProjectViewSchema.parse(await forward.json()).head?.id).toBe(head.id);
    const stranger = await guest();
    const theirs = await move(stranger, deps, started.projectId, {
      versionId: parentId,
      expectedHeadId: head.id,
    });
    expect(theirs.status).toBe(404);
  }, 120_000);

  it("shows the build as it lands: a draft preview rebuilt from the run's settled units", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    await appendEvent(
      app,
      {
        runId: started.runId,
        workspaceId: owner.session.workspaceId,
        userId: owner.session.userId,
      },
      {
        type: "studio.unit.settled",
        stepId: "compose",
        payload: {
          unitId: "u_aaaaaaaaaaaaaaaaaaaaaaaa",
          step: "compose",
          kind: "user",
          source: "user",
          attempts: 0,
          modelsTried: 0,
          failures: [],
          ops: [{ op: "set_meta", name: "Paws mid-build" }],
        },
      },
    );
    const response = await handleRunDraft(
      call(`/api/studio/projects/${started.projectId}/runs/${started.runId}/draft`, owner),
      started.projectId,
      started.runId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    const draft = DraftPreviewSchema.parse(await response.json());
    expect(draft.units).toBe(1);
    expect(draft.bundle.versionId).toBe(started.scaffoldVersionId);
    const page = await previewContentOutcome(
      new Request(`${STUDIO_TEST_ORIGIN}${draft.bundle.basePath}index.html`, {
        headers: { "sec-fetch-dest": "iframe" },
      }),
      draft.bundle.token,
      ["index.html"],
      deps,
      STUDIO_ON,
    );
    expect(page.type).toBe("file");
    expect(page.type === "file" ? page.file.content : "").toContain("Paws mid-build");
    const stranger = await guest();
    const refused = await handleRunDraft(
      call(`/api/studio/projects/${started.projectId}/runs/${started.runId}/draft`, stranger),
      started.projectId,
      started.runId,
      deps,
      STUDIO_ON,
    );
    expect(refused.status).toBe(404);
    const other = await created(owner, deps);
    const wrongProject = await handleRunDraft(
      call(`/api/studio/projects/${other.projectId}/runs/${started.runId}/draft`, owner),
      other.projectId,
      started.runId,
      deps,
      STUDIO_ON,
    );
    expect(wrongProject.status).toBe(404);
  });
});

describe("reads", () => {
  it("lists kit and code projects in one response without reading each head version", async () => {
    const owner = await guest();
    const counted = { headVersion: 0, listProjects: 0 };
    const deps = apiDeps(recordingRunner().runner, (parts) => ({
      ...parts,
      store: {
        ...parts.store,
        headVersion: (projectId) => {
          counted.headVersion += 1;
          return parts.store.headVersion(projectId);
        },
        listProjects: (limit) => {
          counted.listProjects += 1;
          return parts.store.listProjects(limit);
        },
      },
    }));
    const started = await created(owner, deps);
    const codeId = randomUUID();
    const code = await createDbCodeProjectStore(app.db, owner.session).createProject({
      id: codeId,
      name: "Booking app",
      templateId: "next-fullstack",
    });
    expect(code.ok).toBe(true);
    counted.headVersion = 0;
    counted.listProjects = 0;
    const list = ProjectListSchema.parse(
      await (await handleListProjects(call("/api/studio/projects", owner), deps, STUDIO_ON)).json(),
    );
    expect(list.projects.map((project) => project.id)).toEqual([started.projectId]);
    expect(list.cards?.[started.projectId]?.brand?.initials).toBeTruthy();
    expect(list.cards?.[started.projectId]?.previewPath).toMatch(/^\/api\/studio\/preview\//);
    expect(list.allowance.projects.used).toBe(1);
    expect(list.code).toMatchObject({ used: 1, limit: 1 });
    expect(list.code?.projects).toMatchObject([
      { id: codeId, name: "Booking app", templateId: "next-fullstack", head: null, versions: 0 },
    ]);
    expect(counted).toEqual({ headVersion: 0, listProjects: 0 });
  });

  it("resumes a yielded run when the project is read, without counting a worker-lost resume", async () => {
    const owner = await guest();
    const recorder = recordingRunner("yielded");
    const deps = apiDeps(recorder.runner);
    const started = await created(owner, deps);
    await drain(deps);
    expect(recorder.calls).toHaveLength(1);
    const read = await view(owner, started.projectId, deps);
    expect(read.activeRun?.runId).toBe(started.runId);
    expect(deps.tasks).toHaveLength(1);
    await drain(deps);
    expect(recorder.calls).toHaveLength(2);
    expect(recorder.calls[1]?.resumeFrom?.length).toBeGreaterThan(0);
    const events = await readAllEvents(app, owner.session.userId, started.runId);
    const resumes = events.filter(
      (event) =>
        event.type === "policy.decided" &&
        z.object({ policyId: z.string() }).safeParse(event.payload).data?.policyId ===
          RESUME_POLICY_ID,
    );
    expect(resumes).toEqual([]);
  });

  it("shows a version with its spec, manifest and a report recomputed on demand", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const response = await handleGetVersion(
      call(
        `/api/studio/projects/${started.projectId}/versions/${started.scaffoldVersionId}`,
        owner,
      ),
      started.projectId,
      started.scaffoldVersionId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    const shown = VersionViewSchema.parse(await response.json());
    expect(specHash(shown.spec)).toBe(shown.version.specHash);
    expect(shown.manifest.kitVersion).toBe(shown.version.kitVersion);
    expect(shown.report?.browser).toBe("not_reported");
    expect(shown.preview.versionId).toBe(started.scaffoldVersionId);
  });

  it("answers the exact served files of a version for the code view, and nothing export-only", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const response = await handleVersionFiles(
      call(
        `/api/studio/projects/${started.projectId}/versions/${started.scaffoldVersionId}/files`,
        owner,
      ),
      started.projectId,
      started.scaffoldVersionId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    const listed = VersionFilesSchema.parse(await response.json());
    const paths = listed.files.map((file) => file.path);
    expect(paths).toContain("index.html");
    expect(paths).not.toContain("site.json");
    const home = listed.files.find((file) => file.path === "index.html");
    expect(home?.content.startsWith("<!doctype html>")).toBe(true);
    expect(home?.bytes).toBe(new TextEncoder().encode(home?.content ?? "").byteLength);
    const stranger = await guest();
    const refused = await handleVersionFiles(
      call(
        `/api/studio/projects/${started.projectId}/versions/${started.scaffoldVersionId}/files`,
        stranger,
      ),
      started.projectId,
      started.scaffoldVersionId,
      deps,
      STUDIO_ON,
    );
    expect(refused.status).toBe(404);
  });

  it("attaches a browser report for display only and never stores it", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const outputHash = started.view.head?.outputHash ?? "";
    const probe = (hash: string) =>
      handleBrowserProbe(
        call(
          `/api/studio/projects/${started.projectId}/versions/${started.scaffoldVersionId}/probe`,
          owner,
          {
            body: {
              outputHash: hash,
              width: 390,
              consoleErrors: 2,
              overflowing: true,
              readyMs: 300,
              interactions: [],
            },
          },
        ),
        started.projectId,
        started.scaffoldVersionId,
        deps,
        STUDIO_ON,
      );
    const stale = await probe("f".repeat(64));
    expect(stale.status).toBe(409);
    const response = await probe(outputHash);
    expect(response.status).toBe(200);
    const body = z
      .object({ report: VerificationReportSchema, label: z.string(), stored: z.literal(false) })
      .parse(await response.json());
    expect(body.report.browser).toBe("reported");
    expect(body.label).toBe(STUDIO_COPY.browserChecks.badge);
    const again = VersionViewSchema.parse(
      await (
        await handleGetVersion(
          call(
            `/api/studio/projects/${started.projectId}/versions/${started.scaffoldVersionId}`,
            owner,
          ),
          started.projectId,
          started.scaffoldVersionId,
          deps,
          STUDIO_ON,
        )
      ).json(),
    );
    expect(again.report?.browser).toBe("not_reported");
  });
});

describe("datasets", () => {
  it("stores an uploaded CSV as a typed table and refuses what Postgres refuses with designed copy", async () => {
    const owner = await guest();
    const deps = apiDeps(recordingRunner().runner);
    const started = await created(owner, deps);
    const upload = (body: CallOptions) =>
      handleUploadDataset(
        call(`/api/studio/projects/${started.projectId}/datasets`, owner, body),
        started.projectId,
        deps,
        STUDIO_ON,
      );
    const response = await upload({
      body: { name: "Walks.csv", text: "Day,Walks\nMon,=1+1\nTue,6\n" },
    });
    expect(response.status).toBe(201);
    const { dataset } = DatasetUploadedSchema.parse(await response.json());
    expect(dataset.columns.map((column) => column.type)).toEqual(["text", "text"]);
    const bytes = await studioStore(app, owner.session).getBlob(
      started.projectId,
      dataset.blobSha256,
    );
    expect(decodeDatasetTable(bytes ?? new Uint8Array())?.rows[0]).toEqual(["Mon", "=1+1"]);

    const notUtf8 = await upload({
      raw: new Uint8Array([
        ...new TextEncoder().encode('{"name":"a.csv","text":"a\\n'),
        0xff,
        ...new TextEncoder().encode('"}'),
      ]),
    });
    expect(notUtf8.status).toBe(400);
    expect((await errorOf(notUtf8)).message).toContain("UTF-8");
    const huge = await upload({ body: { name: "big.csv", text: "x".repeat(2 * 1024 * 1024) } });
    expect(huge.status).toBe(413);
    expect((await errorOf(huge)).message).toContain(STUDIO_COPY.datasetRules);
    for (let index = 1; index < 6; index += 1)
      expect(
        (await upload({ body: { name: `t${String(index)}.csv`, text: `n\n${String(index)}\n` } }))
          .status,
      ).toBe(201);
    const seventh = await upload({ body: { name: "t7.csv", text: "n\n7\n" } });
    expect(seventh.status).toBe(409);
    expect((await errorOf(seventh)).code).toBe("limit_reached");
  });
});

describe("branch", () => {
  it("creates a second project whose version 0 equals the source version, with its datasets copied", async () => {
    const owner = await guest();
    const stranger = await guest();
    const models = noModels();
    const deps = apiDeps(realRunner(models));
    const started = await created(owner, deps, {
      brief: "A dashboard of my dog walks",
      csv: { name: "walks.csv", text: "Day,Walks\nMon,4\nTue,6\n" },
    });
    deps.tasks.splice(0);
    await finishRun(owner, started.runId);
    const foreign = await handleBranchProject(
      call(`/api/studio/projects/${started.projectId}/branch`, stranger, {
        body: { versionId: started.scaffoldVersionId },
      }),
      started.projectId,
      deps,
      STUDIO_ON,
    );
    expect(foreign.status).toBe(404);
    const response = await handleBranchProject(
      call(`/api/studio/projects/${started.projectId}/branch`, owner, {
        body: { versionId: started.scaffoldVersionId },
      }),
      started.projectId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(201);
    const branched = z
      .object({ projectId: z.uuid(), runId: z.uuid() })
      .parse(await response.json());
    await drain(deps);
    expect(models.urls).toEqual([]);
    const store = studioStore(app, owner.session);
    const source = await store.getVersion(started.projectId, started.scaffoldVersionId);
    const head = await store.headVersion(branched.projectId);
    if (source === null || head === null) throw new Error("expected both versions");
    expect(head).toMatchObject({ number: 0, parentVersionId: null });
    expect(specHash(head.spec)).toBe(specHash(rehomeSpec(source.spec, branched.projectId)));
    expect((await store.getProject(branched.projectId))?.name).toBe(source.spec.name);
    const sha = source.spec.datasets[0]?.blobSha256 ?? "";
    expect(await store.getBlob(branched.projectId, sha)).toEqual(
      await store.getBlob(started.projectId, sha),
    );
  }, 120_000);
});
