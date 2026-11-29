import {
  createStudioAskContext,
  loadRuntimePrompts,
  type StudioAskContextOptions,
} from "@delegate/runtime/server";
import {
  EnhanceResponseSchema,
  ProjectSettingsSchema,
  ProjectStartedSchema,
  ProjectViewSchema,
  StudioChatEventSchema,
  StudioPlanDraftSchema,
  type StudioChatEvent,
} from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { appendEvent } from "../runs";
import { createRateLimiter, resolveGuest, signSession, type GuestSession } from "../session";
import {
  handleCreateSkill,
  handleSaveWorkspace,
  type WorkspaceProfileDeps,
} from "../workspace-profile-api";
import {
  handleStudioChat,
  handleStudioEnhance,
  handleStudioPlan,
  type StudioAskDeps,
} from "./ask-api";
import { studioMissionDeps } from "./deps";
import { handleCreateChange, handleCreateProject, handleGetProject } from "./projects-api";
import {
  handleDeleteProject,
  handleGetProjectSettings,
  handleSaveProjectSettings,
} from "./settings-api";
import { STUDIO_ON, STUDIO_TEST_ORIGIN, STUDIO_TEST_SECRET, studioTestDeps } from "./testing";

type Provider = ReturnType<NonNullable<StudioAskContextOptions["createProvider"]>>;

let app: AppDatabase;
const prompts = loadRuntimePrompts();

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

let address = 40;

function call(route: string, owner: Guest, body?: unknown, method?: string): Request {
  address += 1;
  return new Request(`${STUDIO_TEST_ORIGIN}${route}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      host: "localhost:3000",
      origin: STUDIO_TEST_ORIGIN,
      cookie: owner.cookie,
      "x-forwarded-for": `198.51.100.${String(address)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function recordingRunner(): { runner: MissionRunner; calls: MissionRunArgs[] } {
  const calls: MissionRunArgs[] = [];
  return {
    calls,
    runner: (args) => {
      calls.push(args);
      return Promise.resolve({ status: "completed" });
    },
  };
}

function deps(runner: MissionRunner): ApiDeps & { tasks: (() => Promise<void>)[] } {
  return studioTestDeps(app, runner, {
    studio: (target, ctx) => studioMissionDeps(target, ctx, STUDIO_ON),
  });
}

async function drain(target: { tasks: (() => Promise<void>)[] }): Promise<void> {
  while (target.tasks.length > 0) await target.tasks.shift()?.();
}

function fakeProvider(text: string): Provider & { requests: { system: string; user: string }[] } {
  const requests: { system: string; user: string }[] = [];
  return {
    id: "fake",
    requests,
    async *stream(request) {
      const last = request.messages.at(-1);
      requests.push({
        system: request.system,
        user: typeof last?.content === "string" ? last.content : JSON.stringify(last?.content),
      });
      await Promise.resolve();
      for (const piece of text.match(/[\s\S]{1,9}/g) ?? [])
        yield { type: "text_delta", text: piece };
      yield {
        type: "usage",
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
      yield { type: "stop", reason: "end" };
    },
  };
}

function askDeps(provider: Provider): StudioAskDeps {
  return {
    limiter: createRateLimiter({ limit: 100, windowMs: 3_600_000 }),
    prompts: () => ({
      studioChat: prompts.studioChat,
      studioPlan: prompts.studioPlan,
      studioEnhance: prompts.studioEnhance,
    }),
    context: (_app, _session, label, signal) =>
      Promise.resolve({
        ctx: createStudioAskContext({
          label,
          env: {},
          audience: "public-demo",
          signal,
          createProvider: () => provider,
        }),
        settle: () => Promise.resolve(),
      }),
  };
}

function workspaceDeps(): WorkspaceProfileDeps {
  return {
    api: studioTestDeps(app),
    fetchSkill: () => Promise.reject(new Error("no network in this test")),
  };
}

async function readEvents(response: Response): Promise<StudioChatEvent[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .map((frame) => frame.split("\n").find((line) => line.startsWith("data: ")))
    .filter((line): line is string => line !== undefined)
    .map((line) => StudioChatEventSchema.parse(JSON.parse(line.slice(6))));
}

async function newProject(owner: Guest, target: ApiDeps, body: Record<string, unknown> = {}) {
  const response = await handleCreateProject(
    call("/api/studio/projects", owner, {
      brief: "A landing page for a dog-walking business in Leeds",
      ...body,
    }),
    target,
    STUDIO_ON,
  );
  expect(response.status).toBe(201);
  return ProjectStartedSchema.parse(await response.json());
}

async function finish(owner: Guest, runId: string): Promise<void> {
  await appendEvent(
    app,
    { runId, workspaceId: owner.session.workspaceId, userId: owner.session.userId },
    { type: "run.failed", payload: { error: { code: "test", message: "Stopped by the test" } } },
  );
}

describe("Studio chat mode over HTTP", () => {
  it("answers with the project as context and makes no version", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const target = deps(recorder.runner);
    const started = await newProject(owner, target);
    await finish(owner, started.runId);
    const before = started.view.versions.length;
    const provider = fakeProvider("Your home page opens with a hero for the dog walks.");
    const response = await handleStudioChat(
      call(`/api/studio/projects/${started.projectId}/chat`, owner, {
        question: "What does my home page show?",
      }),
      started.projectId,
      target,
      askDeps(provider),
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const events = await readEvents(response);
    expect(events.some((event) => event.type === "delta")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "done",
      answer: "Your home page opens with a hero for the dog walks.",
    });
    expect(provider.requests[0]?.user).toContain("<project");
    expect(provider.requests[0]?.user).toContain(started.view.project.name);
    const after = await handleGetProject(
      call(`/api/studio/projects/${started.projectId}`, owner),
      started.projectId,
      target,
      STUDIO_ON,
    );
    const view = (await after.json()) as { versions: unknown[]; activeRun: unknown };
    expect(view.versions).toHaveLength(before);
    expect(view.activeRun).toBeNull();
    expect(target.tasks).toHaveLength(1);
    await drain(target);
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]?.input).toMatchObject({ mode: "create" });
  });
});

describe("Studio plan mode over HTTP", () => {
  it("returns a valid plan, and approving it starts a build that carries the plan", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const target = deps(recorder.runner);
    const plan = {
      title: "Dog walks in Leeds",
      summary: "A site that explains the walks and takes booking requests.",
      pages: [{ title: "Home", purpose: "Explain the offer.", sections: ["Hero", "Pricing"] }],
      data: [],
      integrations: [],
      steps: ["Compose the home page", "Write the words"],
    };
    const response = await handleStudioPlan(
      call("/api/studio/plan", owner, { request: "A site for my dog-walking business" }),
      null,
      target,
      askDeps(fakeProvider(JSON.stringify(plan))),
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    const draft = StudioPlanDraftSchema.parse(await response.json());
    expect(draft.plan).toEqual(plan);
    const edited = { ...draft.plan, title: "Leeds dog walks" };
    const started = await newProject(owner, target, { plan: edited });
    await drain(target);
    expect(recorder.calls[0]?.input).toMatchObject({
      mode: "create",
      projectId: started.projectId,
      plan: edited,
    });
  });
});

describe("Studio prompt improvement over HTTP", () => {
  it("rewrites the request on the home prompt and inside a project, and makes no version", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const target = deps(recorder.runner);
    const improved = {
      text: "A one-page site for a dog walker in Leeds with the walks on offer and a booking request form.",
      notes: ["Listed the sections"],
    };
    const home = await handleStudioEnhance(
      call("/api/studio/enhance", owner, { text: "dog walking site" }),
      target,
      askDeps(fakeProvider(JSON.stringify(improved))),
      STUDIO_ON,
    );
    expect(home.status).toBe(200);
    expect(EnhanceResponseSchema.parse(await home.json())).toEqual(improved);
    const started = await newProject(owner, target);
    await finish(owner, started.runId);
    const provider = fakeProvider(JSON.stringify(improved));
    const inside = await handleStudioEnhance(
      call("/api/studio/enhance", owner, {
        text: "make it nicer",
        projectId: started.projectId,
      }),
      target,
      askDeps(provider),
      STUDIO_ON,
    );
    expect(inside.status).toBe(200);
    expect(provider.requests[0]?.user).toContain("<current_project>");
    const after = await handleGetProject(
      call(`/api/studio/projects/${started.projectId}`, owner, undefined, "GET"),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(ProjectViewSchema.parse(await after.json()).versions).toHaveLength(
      started.view.versions.length,
    );
  });

  it("refuses a request that is too short and an unknown project", async () => {
    const owner = await guest();
    const target = deps(recordingRunner().runner);
    const short = await handleStudioEnhance(
      call("/api/studio/enhance", owner, { text: "a" }),
      target,
      askDeps(fakeProvider("{}")),
      STUDIO_ON,
    );
    expect(short.status).toBe(400);
    const unknown = await handleStudioEnhance(
      call("/api/studio/enhance", owner, {
        text: "make it nicer",
        projectId: "00000000-0000-4000-8000-000000000999",
      }),
      target,
      askDeps(fakeProvider("{}")),
      STUDIO_ON,
    );
    expect(unknown.status).toBe(404);
  });
});

describe("instructions and skills reach the Studio input", () => {
  it("carries workspace and project instructions and expands a slash skill", async () => {
    const owner = await guest();
    const recorder = recordingRunner();
    const target = deps(recorder.runner);
    const saved = await handleSaveWorkspace(
      call(
        "/api/settings/workspace",
        owner,
        { instructions: "Write in British English." },
        "PATCH",
      ),
      workspaceDeps(),
    );
    expect(saved.status).toBe(200);
    const skill = await handleCreateSkill(
      call("/api/settings/workspace/skills", owner, {
        name: "warm-tone",
        body: "Write like a friendly neighbour.",
        triggers: ["cosy"],
      }),
      workspaceDeps(),
    );
    expect(skill.status).toBe(201);
    const started = await newProject(owner, target);
    await finish(owner, started.runId);
    const settings = await handleSaveProjectSettings(
      call(
        `/api/studio/projects/${started.projectId}/settings`,
        owner,
        { instructions: "Mention Leeds in every hero.", category: "business", analytics: true },
        "PATCH",
      ),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(settings.status).toBe(200);
    const change = await handleCreateChange(
      call(`/api/studio/projects/${started.projectId}/changes`, owner, {
        parentVersionId: started.scaffoldVersionId,
        request: "Add a pricing section /warm-tone",
      }),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(change.status).toBe(202);
    await drain(target);
    const input = recorder.calls.at(-1)?.input;
    expect(input).toMatchObject({
      mode: "change",
      request: "Add a pricing section",
      guidance: {
        workspace: "Write in British English.",
        project: "Mention Leeds in every hero.",
        skills: [{ name: "warm-tone", body: "Write like a friendly neighbour.", how: "slash" }],
      },
    });
  });
});

describe("project settings", () => {
  it("save and reload, and deleting the project removes it", async () => {
    const owner = await guest();
    const target = deps(recordingRunner().runner);
    const started = await newProject(owner, target);
    const route = `/api/studio/projects/${started.projectId}/settings`;
    const saved = await handleSaveProjectSettings(
      call(
        route,
        owner,
        {
          description: "Bookings for dog walks",
          category: "business",
          instructions: "Keep it short.",
          linkVisibility: "paused",
          analytics: true,
        },
        "PATCH",
      ),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(saved.status).toBe(200);
    const reloaded = await handleGetProjectSettings(
      call(route, owner),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(ProjectSettingsSchema.parse(await reloaded.json())).toMatchObject({
      tier: "kit",
      description: "Bookings for dog walks",
      category: "business",
      instructions: "Keep it short.",
      linkVisibility: "paused",
      analytics: true,
    });
    const busy = await handleDeleteProject(
      call(route, owner, undefined, "DELETE"),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(busy.status).toBe(409);
    await finish(owner, started.runId);
    const removed = await handleDeleteProject(
      call(route, owner, undefined, "DELETE"),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(removed.status).toBe(204);
    const gone = await handleGetProject(
      call(`/api/studio/projects/${started.projectId}`, owner),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(gone.status).toBe(404);
    const settingsGone = await handleGetProjectSettings(
      call(route, owner),
      started.projectId,
      target,
      STUDIO_ON,
    );
    expect(settingsGone.status).toBe(404);
  });
});
