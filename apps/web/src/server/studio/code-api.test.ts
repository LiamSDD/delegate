import {
  quotaLimit,
  SANDBOX_CPU,
  STUDIO_CODE_COPY,
  STUDIO_QUOTAS,
  type StudioCodeMissionDeps,
} from "@delegate/studio";
import { createFakeStudioCodeDeps } from "@delegate/studio/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CODE_TIER, STUDIO } from "@/flags";

import type { ApiDeps } from "../api";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { getRunRecord } from "../runs";
import { createRateLimiter } from "../session";
import {
  handleCodeChange,
  handleCreateCodeProject,
  handleGetCodeProject,
  handleSandboxUsage,
} from "./code-api";
import { studioCodeMissionDeps } from "./code-deps";
import { codeProjectStore, codeTemplates } from "./code-store";
import { STUDIO_OFF, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";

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
  code: () => StudioCodeMissionDeps | undefined;
  address: string;
}

let addresses = 0;
const nextAddress = (): string => `198.51.100.${String((addresses += 1))}`;

function wire(
  options: { fake?: Parameters<typeof createFakeStudioCodeDeps>[0]; unavailable?: boolean } = {},
): Wired {
  const runs: MissionRunArgs[] = [];
  const runner: MissionRunner = (args) => {
    runs.push(args);
    return Promise.resolve({ status: "completed" });
  };
  let latest: StudioCodeMissionDeps | undefined;
  const fake = createFakeStudioCodeDeps(options.fake);
  const studioCode = (database: AppDatabase, ctx: { userId: string; workspaceId: string }) => {
    if (options.unavailable === true) return Promise.resolve(undefined);
    latest = {
      ...fake,
      templates: codeTemplates(),
      newId: () => crypto.randomUUID(),
      store: codeProjectStore(database, ctx),
      workspaceId: ctx.workspaceId,
      subject: ctx.userId,
    };
    return Promise.resolve(latest);
  };
  return {
    deps: studioTestDeps(app, runner, { studioCode }),
    runs,
    code: () => latest,
    address: nextAddress(),
  };
}

const json = (body: unknown, cookie?: string, address: string = nextAddress()) => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-forwarded-for": address,
    ...(cookie === undefined ? {} : { cookie }),
  },
  body: JSON.stringify(body),
});

function cookieOf(response: Response): string {
  const value = response.headers.get("set-cookie") ?? "";
  return value.split(";")[0] ?? "";
}

async function create(
  wired: Wired,
  body: unknown = { brief: "A todo list that remembers my tasks" },
  cookie?: string,
) {
  return handleCreateCodeProject(
    studioTestRequest("/api/studio/code/projects", json(body, cookie, wired.address)),
    wired.deps,
    STUDIO_ON,
  );
}

describe("code tier API", () => {
  it("answers 404 for every handler while the code tier is off", async () => {
    const wired = wire();
    const get = () => studioTestRequest("/api/studio/code/projects");
    for (const response of [
      await handleCreateCodeProject(
        studioTestRequest("/x", json({ brief: "hello" })),
        wired.deps,
        STUDIO_OFF,
      ),
      await handleGetCodeProject(get(), PROJECT, wired.deps, STUDIO_OFF),
      await handleCodeChange(studioTestRequest("/x", json({})), PROJECT, wired.deps, STUDIO_OFF),
      await handleSandboxUsage(get(), wired.deps, STUDIO_OFF),
    ]) {
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("reports an unavailable sandbox as a plain answer, not a server error", async () => {
    const wired = wire({ unavailable: true });
    const response = await handleSandboxUsage(
      studioTestRequest("/api/studio/code/usage"),
      wired.deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      usage: null,
      message: STUDIO_CODE_COPY.sandboxUnavailable,
      templates: [],
    });
  });

  it("offers the kit and charges nothing when the sandbox or the code tier is unavailable", async () => {
    const wired = wire({ unavailable: true });
    const response = await create(wired);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: "sandbox_unavailable", message: STUDIO_CODE_COPY.sandboxUnavailable },
      fallback: { tier: "kit", message: STUDIO_CODE_COPY.fallbackToKit },
    });
    expect(wired.deps.tasks).toHaveLength(0);
  });

  it("creates the project, commits the scaffold as version 0 under the run, and schedules the mission", async () => {
    const wired = wire();
    const response = await create(wired);
    expect(response.status).toBe(202);
    const created = (await response.json()) as {
      projectId: string;
      runId: string;
      scaffoldVersionId: string;
      label: string;
    };
    expect(created.label).toBe("Experimental");
    const code = wired.code();
    const scaffold = await code?.store.getVersion(created.projectId, created.scaffoldVersionId);
    expect(scaffold?.version).toMatchObject({
      number: 0,
      status: "scaffold",
      runId: created.runId,
      parentVersionId: null,
    });
    expect(wired.deps.tasks).toHaveLength(1);
    await Promise.all(wired.deps.tasks.map((task) => task()));
    expect(wired.runs[0]).toMatchObject({
      missionId: "studio-code",
      input: {
        mode: "create",
        projectId: created.projectId,
        scaffoldVersionId: created.scaffoldVersionId,
        templateId: "vite-react",
      },
    });
    expect(wired.runs[0]?.studioCode).toBeDefined();
    const record = await getRunRecord(app, code?.subject ?? "", created.runId);
    expect(record?.mission).toBe("studio-code");

    const cookie = cookieOf(response);
    const read = await handleGetCodeProject(
      studioTestRequest(`/api/studio/code/projects/${created.projectId}`, { headers: { cookie } }),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(read.status).toBe(200);
    const view = (await read.json()) as {
      head: { files: { path: string; source: string }[] };
      usage: { tier: string };
    };
    expect(view.head.files.map((file) => file.path)).toEqual([
      "src/App.test.tsx",
      "src/App.tsx",
      "src/main.tsx",
      "src/styles.css",
    ]);
    expect(view.head.files[0]?.source).toBe("template");
    expect(view.usage.tier).toBe("guest");

    const stranger = await handleGetCodeProject(
      studioTestRequest(`/api/studio/code/projects/${created.projectId}`),
      created.projectId,
      wire().deps,
      STUDIO_ON,
    );
    expect(stranger.status).toBe(404);
  });

  it("refuses a guest over the day's allowance before creating anything, with the copy and the kit", async () => {
    const fake = createFakeStudioCodeDeps();
    const deps = studioTestDeps(app, () => Promise.resolve({ status: "completed" as const }), {
      studioCode: (_database, ctx) =>
        fake.meter
          .reserve({
            workspaceId: ctx.workspaceId,
            subject: ctx.userId,
            tier: "guest",
            ms: SANDBOX_CPU.guestDailyMs,
          })
          .then(() => ({ ...fake, workspaceId: ctx.workspaceId, subject: ctx.userId })),
    });
    const response = await handleCreateCodeProject(
      studioTestRequest("/api/studio/code/projects", json({ brief: "A counter" })),
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: { code: "sandbox_quota", message: STUDIO_CODE_COPY.quotaDay },
      fallback: { tier: "kit" },
    });
    expect(deps.tasks).toHaveLength(0);
  });

  it("starts a build on the visitor's own sandbox when Delegate's shared time is used up", async () => {
    const fake = createFakeStudioCodeDeps();
    const deps = studioTestDeps(app, () => Promise.resolve({ status: "completed" as const }), {
      studioCode: (database, ctx) =>
        fake.meter
          .reserve({
            workspaceId: ctx.workspaceId,
            subject: ctx.userId,
            tier: "guest",
            ms: SANDBOX_CPU.guestDailyMs,
          })
          .then(() => ({
            ...fake,
            templates: codeTemplates(),
            newId: () => crypto.randomUUID(),
            store: codeProjectStore(database, ctx),
            workspaceId: ctx.workspaceId,
            subject: ctx.userId,
            sandboxSource: "own" as const,
          })),
    });
    const response = await handleCreateCodeProject(
      studioTestRequest("/api/studio/code/projects", json({ brief: "A counter" })),
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(202);
    expect(deps.tasks).toHaveLength(1);
  });

  it("accepts a server template from a workspace without GitHub and validates the request", async () => {
    const wired = wire();
    const next = await create(wired, { brief: "A booking app", templateId: "next-app" });
    expect(next.status).toBe(202);
    const invalid = await create(wired, { brief: "x", extra: true });
    expect(invalid.status).toBe(400);
  });

  it("builds next-fullstack only while full-stack is on, with or without GitHub", async () => {
    const brief = { brief: "A SaaS with sign-in and payments", templateId: "next-fullstack" };
    const shipped = STUDIO as Record<keyof typeof STUDIO, boolean>;
    const before = shipped.fullStack;
    try {
      shipped.fullStack = false;
      const off = wire({ fake: { guest: false } });
      const refused = await handleCreateCodeProject(
        studioTestRequest("/api/studio/code/projects", json(brief)),
        off.deps,
        { NODE_ENV: "production" },
      );
      expect(refused.status).toBe(400);
      expect(off.deps.tasks).toHaveLength(0);
      shipped.fullStack = true;
      const on = wire({ fake: { guest: false } });
      const started = await handleCreateCodeProject(
        studioTestRequest("/api/studio/code/projects", json(brief)),
        on.deps,
        { NODE_ENV: "production" },
      );
      expect(started.status).toBe(202);
      expect(await started.json()).toMatchObject({ templateId: "next-fullstack" });
    } finally {
      shipped.fullStack = before;
    }

    const visitor = wire();
    expect((await create(visitor, brief)).status).toBe(202);
  });

  it("starts a change only from the current head and reports usage", async () => {
    const wired = wire({ fake: { guest: false } });
    const response = await create(wired);
    const created = (await response.json()) as { projectId: string; scaffoldVersionId: string };
    const cookie = cookieOf(response);
    const stale = await handleCodeChange(
      studioTestRequest(
        "/x",
        json({ request: "Add a dark mode", parentVersionId: RUN }, cookie, wired.address),
      ),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(stale.status).toBe(409);
    const ok = await handleCodeChange(
      studioTestRequest(
        "/x",
        json(
          { request: "Add a dark mode", parentVersionId: created.scaffoldVersionId },
          cookie,
          wired.address,
        ),
      ),
      created.projectId,
      wired.deps,
      STUDIO_ON,
    );
    expect(ok.status).toBe(202);
    const usage = await handleSandboxUsage(
      studioTestRequest("/x", { headers: { cookie } }),
      wired.deps,
      STUDIO_ON,
    );
    expect(await usage.json()).toMatchObject({
      usage: { studioLimitMs: SANDBOX_CPU.studioMonthlyMs },
      message: null,
    });
  });

  it("gives no mission dependencies while the code tier is off", async () => {
    const ctx = { runId: RUN, workspaceId: PROJECT, userId: RUN };
    expect(await studioCodeMissionDeps(null as never, ctx, STUDIO_OFF)).toBeUndefined();
  });
});

describe("the code tier for every visitor", () => {
  const habit = () =>
    studioTestRequest(
      "/api/studio/code/projects",
      json({ brief: "a habit tracker", templateId: "vite-react" }),
    );

  it("starts a code build for a workspace without GitHub and with no opt-in switch", async () => {
    const wired = wire();
    const response = await handleCreateCodeProject(
      studioTestRequest(
        "/api/studio/code/projects",
        json({ brief: "a habit tracker", templateId: "vite-react" }, undefined, wired.address),
      ),
      wired.deps,
      { NODE_ENV: "production" },
    );
    expect(response.status).toBe(202);
    expect(wired.deps.tasks).toHaveLength(1);
  });

  it("refuses a workspace without GitHub before any sandbox is reserved when the switch is off", async () => {
    const shipped = CODE_TIER as { guests: boolean };
    shipped.guests = false;
    try {
      const wired = wire();
      const response = await handleCreateCodeProject(habit(), wired.deps, {
        NODE_ENV: "development",
        DELEGATE_STUDIO: "1",
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { message: STUDIO_CODE_COPY.codeTierOff },
        fallback: { tier: "kit" },
      });
      expect(wired.runs).toHaveLength(0);
      expect(wired.deps.tasks).toHaveLength(0);
    } finally {
      shipped.guests = true;
    }
  });
});

describe("code build limits", () => {
  async function refusal(response: Response) {
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await response.json()) as {
      error: { message: string };
      fallback?: { tier: string };
    };
    expect(body.fallback?.tier).toBe("kit");
    expect(body.error.message).not.toMatch(/\bguests?\b|\bdemo\b|github|sign in/i);
    return body.error.message;
  }

  it("refuses a fifth build from one address even with a fresh cookie each time", async () => {
    const wired = wire();
    for (let built = 0; built < STUDIO_QUOTAS["code.build.ip.day"].limit; built += 1)
      expect((await create(wired)).status).toBe(202);
    const message = await refusal(await create(wired));
    expect(message).toBe(STUDIO_CODE_COPY.quotaDay);
    expect(wired.deps.tasks).toHaveLength(STUDIO_QUOTAS["code.build.ip.day"].limit);
  });

  it("refuses a third build in an hour from one workspace without GitHub, counting changes, from any address", async () => {
    const wired = wire();
    const response = await create(wired);
    expect(response.status).toBe(202);
    const created = (await response.json()) as { projectId: string; scaffoldVersionId: string };
    const cookie = cookieOf(response);
    const change = () =>
      handleCodeChange(
        studioTestRequest(
          "/x",
          json({ request: "Add a dark mode", parentVersionId: created.scaffoldVersionId }, cookie),
        ),
        created.projectId,
        wired.deps,
        STUDIO_ON,
      );
    const allowance = quotaLimit("code.build.workspace.hour", true);
    for (let built = 1; built < allowance; built += 1) expect((await change()).status).toBe(202);
    expect(await refusal(await change())).toBe(STUDIO_CODE_COPY.busy);
    expect(wired.deps.tasks).toHaveLength(allowance);
  });

  it("refuses builds from an address over the network run limit", async () => {
    const wired = wire();
    wired.deps.ipLimiter = createRateLimiter({ limit: 1, windowMs: 3_600_000 });
    expect((await create(wired)).status).toBe(202);
    const message = await refusal(await create(wired));
    expect(message).toMatch(/^Busy right now\. Try again in /);
  });
});
