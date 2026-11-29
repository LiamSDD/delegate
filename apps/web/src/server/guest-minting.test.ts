import { createStudioAskContext, loadRuntimePrompts } from "@delegate/runtime/server";
import { ProjectListSchema, STUDIO_QUOTAS } from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { mintableGuest } from "./api";
import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { takeGlobalQuota } from "./quota";
import { createRateLimiter, isLiveSession, resolveGuest, signSession } from "./session";
import { handleStudioChat, type StudioAskDeps } from "./studio/ask-api";
import { studioMissionDeps } from "./studio/deps";
import { handleListProjects } from "./studio/projects-api";
import {
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  STUDIO_TEST_SECRET,
  studioTestDeps,
} from "./studio/testing";
import { handleExportWorkspace, handleGetWorkspace } from "./workspace-profile-api";

let app: AppDatabase;
const prompts = loadRuntimePrompts();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function request(
  path: string,
  init: { address: string; cookie?: string; method?: string; body?: unknown },
): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers: {
      host: "localhost:3000",
      origin: STUDIO_TEST_ORIGIN,
      "x-forwarded-for": init.address,
      ...(init.cookie === undefined ? {} : { cookie: init.cookie }),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

function deps() {
  return studioTestDeps(app, null, {
    studio: (target, ctx) => studioMissionDeps(target, ctx, STUDIO_ON),
  });
}

function workspaceDeps() {
  return {
    api: studioTestDeps(app),
    fetchSkill: () => Promise.reject(new Error("no network in this test")),
  };
}

describe("reads never create a workspace", () => {
  it("lists no projects and sets no cookie for a request without one", async () => {
    const response = await handleListProjects(
      request("/api/studio/projects", { address: "203.0.113.10" }),
      deps(),
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(ProjectListSchema.parse(await response.json()).projects).toEqual([]);
  });

  it("answers the default workspace settings and skills without a cookie", async () => {
    const settings = await handleGetWorkspace(
      request("/api/settings/workspace", { address: "203.0.113.11" }),
      workspaceDeps(),
    );
    expect(settings.status).toBe(200);
    expect(settings.headers.get("set-cookie")).toBeNull();
    expect(await settings.json()).toMatchObject({ profile: { name: "Workspace" }, skills: [] });

    const exported = await handleExportWorkspace(
      request("/api/settings/workspace/export", { address: "203.0.113.11" }),
      workspaceDeps(),
    );
    expect(exported.status).toBe(404);
    expect(exported.headers.get("set-cookie")).toBeNull();
  });

  it("still reads the caller's own workspace when the cookie is valid", async () => {
    const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
    const cookie = `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}`;
    const response = await handleGetWorkspace(
      request("/api/settings/workspace", { address: "203.0.113.12", cookie }),
      workspaceDeps(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      profile: { workspaceId: session.workspaceId },
    });
  });
});

describe("new workspaces per address", () => {
  it("creates at most the daily allowance from one address, then answers busy", async () => {
    const limit = STUDIO_QUOTAS["workspace.ip.day"].limit;
    const target = studioTestDeps(app);
    const address = "198.51.100.200";
    for (let i = 0; i < limit; i++) {
      const minted = await mintableGuest(request("/api/runs", { address }), app, target);
      if (minted instanceof Response) throw new Error(`refused after ${String(i)}`);
      expect(minted.headers["Set-Cookie"]).toContain("delegate_session=");
      expect(await isLiveSession(app, minted.session)).toBe(true);
    }
    const refused = await mintableGuest(request("/api/runs", { address }), app, target);
    if (!(refused instanceof Response)) throw new Error("expected a refusal");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toMatch(/^\d+$/);
    const body = (await refused.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.message).toMatch(/^Busy right now\. Try again in /);

    const elsewhere = await mintableGuest(
      request("/api/runs", { address: "198.51.100.201" }),
      app,
      target,
    );
    expect(elsewhere).not.toBeInstanceOf(Response);
  });

  it("never refuses a visitor who already has a workspace", async () => {
    const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
    const cookie = `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}`;
    const minted = await mintableGuest(
      request("/api/runs", { address: "198.51.100.200", cookie }),
      app,
      studioTestDeps(app),
    );
    if (minted instanceof Response) throw new Error("refused a returning visitor");
    expect(minted.session).toEqual(session);
    expect(minted.headers).toEqual({});
  });
});

describe("Studio chat and plan share a per-address and a global allowance", () => {
  function askDeps(): StudioAskDeps & { asked: number } {
    const state = { asked: 0 };
    return {
      get asked() {
        return state.asked;
      },
      limiter: createRateLimiter({ limit: 1_000, windowMs: 3_600_000 }),
      prompts: () => ({
        studioChat: prompts.studioChat,
        studioPlan: prompts.studioPlan,
        studioEnhance: prompts.studioEnhance,
      }),
      context: (_app, _session, label, signal) => {
        state.asked += 1;
        return Promise.resolve({
          ctx: createStudioAskContext({ label, env: {}, audience: "public-demo", signal }),
          settle: () => Promise.resolve(),
        });
      },
    };
  }

  it("answers busy once an address has used its hour, even with a fresh cookie each time", async () => {
    const address = "192.0.2.77";
    for (let i = 0; i < STUDIO_QUOTAS["ask.ip.hour"].limit; i++)
      await takeGlobalQuota(app, "ask.ip.hour", address);
    const ask = askDeps();
    const response = await handleStudioChat(
      request("/api/studio/chat", {
        address,
        method: "POST",
        body: { question: "What can you build?" },
      }),
      null,
      deps(),
      ask,
      STUDIO_ON,
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("set-cookie")).toBeNull();
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/^Busy right now\. Try again in /);
    expect(ask.asked).toBe(0);
  });

  it("does not create a workspace for a question asked without a cookie", async () => {
    const ask = askDeps();
    const response = await handleStudioChat(
      request("/api/studio/chat", {
        address: "192.0.2.78",
        method: "POST",
        body: { question: "What can you build?" },
      }),
      null,
      deps(),
      ask,
      STUDIO_ON,
    );
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(ask.asked).toBe(1);
    await response.body?.cancel();
  });
});
