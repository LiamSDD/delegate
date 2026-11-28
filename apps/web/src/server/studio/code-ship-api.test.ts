import type { StudioCodeMissionDeps } from "@delegate/studio";
import { codeFile } from "@delegate/studio/node";
import { createFakeStudioCodeDeps } from "@delegate/studio/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { STUDIO } from "@/flags";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { createRunRecord, getRunRecord } from "../runs";
import { type GuestSession, resolveGuest, SESSION_COOKIE, signSession } from "../session";
import { handleCreateCodeProject } from "./code-api";
import {
  CODE_SHIP_COPY,
  CodeShipRequestSchema,
  handleCodeShipDecision,
  handleStartCodeShip,
} from "./code-ship-api";
import { codeProjectStore, codeTemplates } from "./code-store";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  STUDIO_TEST_SECRET,
  studioTestDeps,
  studioTestRequest,
} from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const VERSION = "33333333-3333-4333-8333-333333333333";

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

function wire(login?: string): Wired {
  const runs: MissionRunArgs[] = [];
  const runner: MissionRunner = (args) => {
    runs.push(args);
    return Promise.resolve({ status: "completed" });
  };
  const fake = createFakeStudioCodeDeps({ guest: login === undefined });
  const studioCode = (
    database: AppDatabase,
    ctx: { userId: string; workspaceId: string },
  ): Promise<StudioCodeMissionDeps> =>
    Promise.resolve({
      ...fake,
      templates: codeTemplates(),
      newId: () => crypto.randomUUID(),
      store: codeProjectStore(database, ctx),
      workspaceId: ctx.workspaceId,
      subject: ctx.userId,
      ...(login === undefined ? {} : { connectedGithubLogin: login }),
    });
  return { deps: studioTestDeps(app, runner, { studioCode }), runs };
}

async function guest(): Promise<{ cookie: string; session: GuestSession }> {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  return { session, cookie: `${SESSION_COOKIE}=${signSession(session, STUDIO_TEST_SECRET)}` };
}

async function verified(session: GuestSession, projectId: string, parent: string) {
  const { runId } = await createRunRecord(app, session, {
    missionId: "studio-code",
    input: {},
    execution: "live",
  });
  const store = codeProjectStore(app, { userId: session.userId, workspaceId: session.workspaceId });
  const scaffold = await store.getVersion(projectId, parent);
  if (scaffold === null) throw new Error("no scaffold");
  const committed = await store.commitVersion({
    id: crypto.randomUUID(),
    projectId,
    parentVersionId: parent,
    runId,
    templateId: scaffold.version.templateId,
    templateVersion: scaffold.version.templateVersion,
    files: [
      ...scaffold.files.map((file) => ({ ...file, source: "template" as const })),
      {
        ...codeFile("src/todos.ts", "export const todos: string[] = [];\n"),
        source: "model" as const,
      },
    ],
    status: "verified",
    buildHash: null,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  return committed.value.id;
}

const post = (path: string, body: unknown, cookie: string, origin = STUDIO_TEST_ORIGIN) =>
  studioTestRequest(path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin },
    body: JSON.stringify(body),
  });

async function project(wired: Wired, cookie: string) {
  const response = await handleCreateCodeProject(
    post("/api/studio/code/projects", { brief: "A todo list that remembers my tasks" }, cookie),
    wired.deps,
    STUDIO_ON,
  );
  expect(response.status).toBe(202);
  return (await response.json()) as { projectId: string; scaffoldVersionId: string };
}

describe("code go-live API", () => {
  it("answers 404 while Studio or full-stack is off", async () => {
    const deps = studioTestDeps(null);
    const request = () => studioTestRequest("/api/studio/code/projects", { method: "POST" });
    expect((await handleStartCodeShip(request(), PROJECT, deps, STUDIO_OFF)).status).toBe(404);
    expect((await handleCodeShipDecision(request(), RUN, deps, STUDIO_OFF)).status).toBe(404);
    const shipped = STUDIO as Record<keyof typeof STUDIO, boolean>;
    const before = shipped.fullStack;
    shipped.fullStack = false;
    try {
      const env = { NODE_ENV: "production" };
      expect((await handleStartCodeShip(request(), PROJECT, deps, env)).status).toBe(404);
      expect((await handleCodeShipDecision(request(), RUN, deps, env)).status).toBe(404);
    } finally {
      shipped.fullStack = before;
    }
  });

  it("validates the request and refuses a cross-origin start", async () => {
    expect(CodeShipRequestSchema.safeParse({ versionId: VERSION, repo: "acme/app" }).success).toBe(
      true,
    );
    expect(CodeShipRequestSchema.safeParse({ versionId: VERSION, repo: "../etc" }).success).toBe(
      false,
    );
    const wired = wire("octocat");
    const { cookie } = await guest();
    const response = await handleStartCodeShip(
      post(
        `/api/studio/code/projects/${PROJECT}/ship`,
        { versionId: VERSION, repo: "acme/app" },
        cookie,
        "https://attacker.example",
      ),
      PROJECT,
      wired.deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(403);
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("starts a studio-code-ship run for a verified version of the caller's project", async () => {
    const wired = wire("octocat");
    const { cookie, session } = await guest();
    const created = await project(wired, cookie);
    wired.deps.tasks.length = 0;
    const scaffold = await handleStartCodeShip(
      post(
        `/api/studio/code/projects/${created.projectId}/ship`,
        { versionId: created.scaffoldVersionId, repo: "octocat/paws" },
        cookie,
      ),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(scaffold.status).toBe(409);
    expect(await scaffold.json()).toMatchObject({ error: { message: CODE_SHIP_COPY.notVerified } });
    const versionId = await verified(session, created.projectId, created.scaffoldVersionId);
    const response = await handleStartCodeShip(
      post(
        `/api/studio/code/projects/${created.projectId}/ship`,
        { versionId, repo: "octocat/paws" },
        cookie,
      ),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(202);
    const body = (await response.json()) as { runId: string; message: string };
    expect(body.message).toBe(CODE_SHIP_COPY.started);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    const started = wired.runs.find((run) => run.missionId === "studio-code-ship");
    expect(started).toMatchObject({
      runId: body.runId,
      input: { projectId: created.projectId, versionId, repo: "octocat/paws" },
    });
    expect(started?.codeShipApprovals).toBeDefined();
    expect(started?.studioCode?.connectedGithubLogin).toBe("octocat");
  });

  it("refuses a project of another workspace with 404", async () => {
    const wired = wire("octocat");
    const owner = await guest();
    const stranger = await guest();
    const created = await project(wired, owner.cookie);
    wired.deps.tasks.length = 0;
    const response = await handleStartCodeShip(
      post(
        `/api/studio/code/projects/${created.projectId}/ship`,
        { versionId: created.scaffoldVersionId, repo: "octocat/paws" },
        stranger.cookie,
      ),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(404);
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("takes decisions only for a code ship run", async () => {
    const wired = wire("octocat");
    const { cookie, session } = await guest();
    const { runId } = await createRunRecord(app, session, {
      missionId: "studio-code",
      input: {},
      execution: "live",
    });
    expect(await getRunRecord(app, session.userId, runId)).not.toBeNull();
    const response = await handleCodeShipDecision(
      post(
        `/api/studio/code/ship/${runId}/decision`,
        { approvalId: "codeship-0123456789abcdef01234567", decision: "approved" },
        cookie,
      ),
      runId,
      wired.deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(404);
  });
});
