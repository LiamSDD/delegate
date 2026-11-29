import { randomBytes } from "node:crypto";

import {
  ArtifactListSchema,
  ArtifactSchema,
  AssistantListSchema,
  ChatAnswerSchema,
  EmbedListSchema,
  EmbedResourceSchema,
  ErrorEnvelopeSchema,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_REPLAYED_HEADER,
  META_OPERATION_IDS,
  MISSION_IDS,
  OPERATIONS,
  PlanDecisionResultSchema,
  RATE_LIMIT_HEADERS,
  REQUEST_ID_HEADER,
  type Run,
  RunEventPageSchema,
  RunListSchema,
  RunSchema,
  StudioFilesSchema,
  StudioProjectSchema,
  StudioStartedSchema,
  StudioVersionListSchema,
} from "@delegate/sdk/contract";
import {
  createDbStudioStore,
  runs,
  studioProjects,
  studioVersions,
  withTenant,
} from "@delegate/db";
import { createEmbedFileCollector } from "@delegate/runtime";
import { fillCounts, ProjectSpecSchema } from "@delegate/studio";
import { createFakeCompiler, createFakeEmbedScanner, sampleSpec } from "@delegate/studio/testing";
import { parseSse } from "@delegate/sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { createSecretBox } from "../secrets";
import { studioMissionDeps } from "../studio/deps";
import { embedApprovalDesk, embedStore } from "../studio/embed-store";
import { studioPublicOrigin } from "../studio/public-origin";
import { handleCreateRun } from "../api";
import { revokeApiToken } from "../api-tokens";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { appendEvent, createRunRecord } from "../runs";
import { workspaceWithMember } from "../member-testing";
import { createRateLimiter, SESSION_COOKIE, signSession } from "../session";
import { configureWebhooks } from "../webhooks/runtime";
import { resetFlushThrottle } from "../webhooks/dispatch";
import type { V1Deps } from "./handlers";
import { createRequestLimiter } from "./rate-limit";
import {
  createBackground,
  createTestWebhooks,
  dispatchV1,
  type SendOptions,
  TEST_ORIGIN,
  TEST_SESSION_SECRET,
  testApiDeps,
  testV1Deps,
  v1Request,
  workspaceWithToken,
} from "./testing";

let app: AppDatabase;
const background = createBackground();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
  configureWebhooks(createTestWebhooks(background).runtime);
});

afterEach(() => {
  resetFlushThrottle();
});

afterAll(async () => {
  await background.stop();
  configureWebhooks(null);
  await app.close();
});

function deps(overrides: Parameters<typeof testV1Deps>[2] = {}): V1Deps {
  return testV1Deps(app, background, overrides);
}

function send(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  options: SendOptions = {},
  using: V1Deps = deps(),
): Promise<Response> {
  return dispatchV1(v1Request(method, path, options), using);
}

async function errorOf(response: Response) {
  const envelope = ErrorEnvelopeSchema.parse(await response.json());
  expect(envelope.error.requestId).toBe(response.headers.get(REQUEST_ID_HEADER));
  return envelope.error;
}

async function createRun(token: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await send("POST", "/runs", { token, body, headers });
  expect(response.status).toBe(201);
  return RunSchema.parse(await response.json());
}

async function getRun(token: string, runId: string): Promise<Run> {
  const response = await send("GET", `/runs/${runId}`, { token });
  expect(response.status).toBe(200);
  return RunSchema.parse(await response.json());
}

async function waitFor(token: string, runId: string, done: (run: Run) => boolean): Promise<Run> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const run = await getRun(token, runId);
    if (done(run)) return run;
    if (Date.now() > deadline) throw new Error(`run ${runId} stayed ${run.status}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const XRAY = { missionId: "company-xray", input: { url: "acme.example" } };
const AUDIT = { missionId: "automation-audit", input: { url: "acme.example" } };

describe("v1 authentication", () => {
  it("answers 401 in the error envelope without a token", async () => {
    const response = await send("GET", "/runs");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const error = await errorOf(response);
    expect(error.code).toBe("unauthorized");
    expect(error.requestId).toMatch(/^req_[0-9a-f]{32}$/);
  });

  it("rejects malformed, unknown and revoked tokens on every operation", async () => {
    const { session, token, tokenId } = await workspaceWithToken(app);
    const run = await createRun(token, XRAY);
    const calls: ["GET" | "POST" | "PUT" | "PATCH" | "DELETE", string, unknown?][] = [
      ["POST", "/runs", XRAY],
      ["GET", "/runs"],
      ["GET", `/runs/${run.id}`],
      ["POST", `/runs/${run.id}/cancel`],
      ["GET", `/runs/${run.id}/events`],
      ["POST", `/runs/${run.id}/plan/approve`],
      ["POST", `/runs/${run.id}/plan/reject`],
      ["GET", `/runs/${run.id}/artifacts`],
      ["GET", `/runs/${run.id}/artifacts/brief`],
      ["GET", "/assistants"],
      ["POST", `/assistants/${run.id}/chat`, { question: "hi" }],
      ["GET", "/model-credentials"],
      ["POST", "/model-credentials", { providerId: "openai", label: "x", values: {} }],
      ["POST", `/model-credentials/${run.id}/test`],
      ["DELETE", `/model-credentials/${run.id}`],
      ["PUT", "/model-credentials/settings", {}],
      ["POST", "/studio/projects", { prompt: "A landing page" }],
      ["GET", `/studio/projects/${run.id}`],
      ["POST", `/studio/projects/${run.id}/changes`, { prompt: "Bigger" }],
      ["GET", `/studio/projects/${run.id}/versions`],
      ["GET", `/studio/projects/${run.id}/files`],
      ["POST", `/studio/projects/${run.id}/embeds`, { origins: ["https://a.example"] }],
      ["GET", `/studio/projects/${run.id}/embeds`],
      ["GET", `/embeds/${run.id}`],
      ["PATCH", `/embeds/${run.id}`, { origins: ["https://a.example"] }],
      ["DELETE", `/embeds/${run.id}`],
      ["POST", `/embeds/${run.id}/activation`, {}],
      ["GET", "/agents"],
      ["POST", "/agents", { spec: {} }],
      ["GET", `/agents/${run.id}`],
      ["PATCH", `/agents/${run.id}`, { spec: {}, version: 1 }],
      ["DELETE", `/agents/${run.id}`],
      ["POST", `/agents/${run.id}/runs`, { message: "hi" }],
      ["POST", `/agents/${run.id}/chat`, { message: "hi" }],
      ["POST", "/hooks", { target_url: "https://hooks.example.com/x", event: "run.completed" }],
      ["DELETE", `/hooks/${run.id}`],
    ];
    expect(calls).toHaveLength(Object.keys(OPERATIONS).length - META_OPERATION_IDS.length);
    for (const bad of ["nope", `${token.slice(0, -2)}xx`, ""]) {
      for (const [method, path, body] of calls) {
        const response = await send(method, path, { token: bad, body });
        expect(response.status, `${method} ${path}`).toBe(401);
      }
    }
    expect(await revokeApiToken(app, session, tokenId)).toBe(true);
    for (const [method, path, body] of calls) {
      const response = await send(method, path, { token, body });
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  it("ignores a valid session cookie: v1 is bearer only", async () => {
    const { session, token } = await workspaceWithToken(app);
    const run = await createRun(token, XRAY);
    const cookie = `${SESSION_COOKIE}=${signSession(session, TEST_SESSION_SECRET)}`;
    const response = await send("GET", `/runs/${run.id}`, { headers: { cookie } });
    expect(response.status).toBe(401);
  });

  it("does not expose side-effect approvals", async () => {
    const paths = Object.values(OPERATIONS).map((spec) => spec.path);
    expect(paths.filter((path) => /ship|approval|tool/.test(path))).toEqual([]);
    const { token } = await workspaceWithToken(app);
    const run = await createRun(token, XRAY);
    for (const path of [`/runs/${run.id}/ship/approve`, `/runs/${run.id}/approvals/abc`]) {
      const response = await send("POST", path, { token, body: { decision: "approved" } });
      expect(response.status).toBe(404);
      expect((await errorOf(response)).code).toBe("not_found");
    }
  });

  it("serves the OpenAPI document without a token", async () => {
    const response = await send("GET", "/openapi.json");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toContain("public");
    const document = (await response.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(document.paths)).toContain("/runs/{runId}/events");
  });
});

describe("v1 rate limiting", () => {
  it("reports the request budget on every response and answers 429 with Retry-After", async () => {
    const { token } = await workspaceWithToken(app);
    const limited = deps({ limiter: createRequestLimiter({ limit: 2, windowMs: 60_000 }) });
    const first = await send("GET", "/runs", { token }, limited);
    expect(first.status).toBe(200);
    expect(first.headers.get(RATE_LIMIT_HEADERS.limit)).toBe("2");
    expect(first.headers.get(RATE_LIMIT_HEADERS.remaining)).toBe("1");
    expect(Number(first.headers.get(RATE_LIMIT_HEADERS.reset))).toBeGreaterThan(0);
    const invalid = await send("GET", "/runs?limit=0", { token }, limited);
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get(RATE_LIMIT_HEADERS.remaining)).toBe("0");
    const third = await send("GET", "/runs", { token }, limited);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(third.headers.get(RATE_LIMIT_HEADERS.remaining)).toBe("0");
    expect((await errorOf(third)).code).toBe("rate_limited");
  });

  it("keeps separate budgets per token", async () => {
    const one = await workspaceWithToken(app);
    const two = await workspaceWithToken(app);
    const limited = deps({ limiter: createRequestLimiter({ limit: 1, windowMs: 60_000 }) });
    expect((await send("GET", "/runs", { token: one.token }, limited)).status).toBe(200);
    expect((await send("GET", "/runs", { token: one.token }, limited)).status).toBe(429);
    expect((await send("GET", "/runs", { token: two.token }, limited)).status).toBe(200);
  });

  it("applies the existing per-user run quota with Retry-After", async () => {
    const { token } = await workspaceWithToken(app);
    const tight = deps({
      api: { guestLimiter: createRateLimiter({ limit: 1, windowMs: 3_600_000 }) },
    });
    expect((await send("POST", "/runs", { token, body: XRAY }, tight)).status).toBe(201);
    const refused = await send("POST", "/runs", { token, body: XRAY }, tight);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await errorOf(refused)).code).toBe("rate_limited");
  });
});

describe("POST /api/v1/runs", () => {
  it("creates a run and answers 201 with its resource and Location", async () => {
    const { token } = await workspaceWithToken(app);
    const response = await send("POST", "/runs", { token, body: XRAY });
    expect(response.status).toBe(201);
    const run = RunSchema.parse(await response.json());
    expect(response.headers.get("location")).toBe(`/api/v1/runs/${run.id}`);
    expect(run).toMatchObject({
      mission: "company-xray",
      target: "acme.example",
      execution: "simulated",
      terminal: false,
      webUrl: `${TEST_ORIGIN}/runs/${run.id}`,
    });
  });

  it("accepts every runnable mission and Autopilot", async () => {
    const { token } = await workspaceWithToken(app);
    const inputs: Record<(typeof MISSION_IDS)[number], Record<string, string>> = {
      "company-xray": { url: "acme.example" },
      "automation-audit": { url: "acme.example", department: "Support" },
      "build-agent": { url: "acme.example", goal: "Answer support questions" },
      "custom-goal": { goal: "Summarise the pricing page of acme.example" },
      "repo-xray": { url: "https://github.com/vercel/next.js", ref: "canary" },
      autopilot: { goal: "Find the best automation for acme.example and build it" },
    };
    for (const missionId of MISSION_IDS) {
      const run = await createRun(token, { missionId, input: inputs[missionId] });
      expect(run.mission, missionId).toBe(missionId);
    }
  });

  it("validates the body with stable codes and issue paths", async () => {
    const { token } = await workspaceWithToken(app);
    const cases: [SendOptions, number, string, RegExp?][] = [
      [
        { body: { missionId: "nope", input: { url: "acme.example" } } },
        400,
        "invalid_request",
        /^missionId:/,
      ],
      [{ body: { missionId: "company-xray", input: {} } }, 400, "invalid_request", /^input\.url:/],
      [
        { body: { missionId: "company-xray", input: { url: "acme.example", goal: "x y z" } } },
        400,
        "invalid_request",
        /^input\.goal:/,
      ],
      [{ body: { ...XRAY, extra: true } }, 400, "invalid_request"],
      [
        { body: { ...XRAY, parentRunId: "0d2f3c1e-3c5e-4d3c-9d55-6f1c3a529b10" } },
        400,
        "invalid_request",
        /^parentRunId:/,
      ],
      [{ rawBody: "{nope", headers: { "content-type": "application/json" } }, 400, "invalid_json"],
      [{ rawBody: "" }, 400, "invalid_request"],
      [
        { rawBody: JSON.stringify(XRAY), headers: { "content-type": "text/plain" } },
        415,
        "unsupported_media_type",
      ],
      [
        {
          body: {
            missionId: "company-xray",
            input: { url: "acme.example", focus: "x".repeat(400) },
            pad: "y".repeat(9_000),
          },
        },
        413,
        "payload_too_large",
      ],
      [
        { body: { missionId: "company-xray", input: { url: "http://127.0.0.1/admin" } } },
        400,
        "invalid_url",
      ],
      [
        { body: { missionId: "repo-xray", input: { url: "https://gitlab.com/a/b" } } },
        400,
        "invalid_url",
      ],
    ];
    for (const [options, status, code, issue] of cases) {
      const response = await send("POST", "/runs", { token, ...options });
      const error = await errorOf(response);
      expect([response.status, error.code], JSON.stringify(options).slice(0, 80)).toEqual([
        status,
        code,
      ]);
      if (issue !== undefined) expect(error.issues?.join("\n") ?? "").toMatch(issue);
    }
  });
});

describe("GET /api/v1/runs/:id and plan decisions", { timeout: 40_000 }, () => {
  it("follows a run to its deliverable through a plan approval", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, AUDIT);
    const waiting = await waitFor(token, created.id, (run) => run.pendingPlan !== null);
    expect(waiting.status).toBe("awaiting_plan_approval");
    expect(waiting.pendingPlan?.length).toBeGreaterThan(0);
    expect(waiting.deliverable).toBeNull();

    const approved = await send("POST", `/runs/${created.id}/plan/approve`, { token });
    expect(approved.status).toBe(200);
    expect(PlanDecisionResultSchema.parse(await approved.json())).toEqual({
      runId: created.id,
      decision: "approved",
    });

    const done = await waitFor(token, created.id, (run) => run.terminal);
    expect(done.status).toBe("completed");
    expect(done.deliverable).toMatchObject({ kind: "automation-audit" });
    expect(done.steps.length).toBeGreaterThan(0);
    expect(done.finishedAt).not.toBeNull();
    expect(done.error).toBeNull();

    const again = await send("POST", `/runs/${created.id}/plan/approve`, { token });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("run_finished");
  });

  it("rejects a plan with a reason and reports the run as failed", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, AUDIT);
    await waitFor(token, created.id, (run) => run.pendingPlan !== null);
    const invalid = await send("POST", `/runs/${created.id}/plan/reject`, {
      token,
      body: { reason: "", other: 1 },
    });
    expect(invalid.status).toBe(400);
    const rejected = await send("POST", `/runs/${created.id}/plan/reject`, {
      token,
      body: { reason: "Too broad" },
    });
    expect(rejected.status).toBe(200);
    const done = await waitFor(token, created.id, (run) => run.terminal);
    expect(done).toMatchObject({ status: "failed", error: { code: "plan_rejected" } });
  });

  it("answers 409 no_pending_plan when nothing waits and 400 for a malformed id", async () => {
    const workspace = await workspaceWithToken(app);
    const { token } = workspace;
    const idle = await seedAssistant(workspace);
    for (const decision of ["approve", "reject"]) {
      const pending = await send("POST", `/runs/${idle.runId}/plan/${decision}`, { token });
      expect(pending.status).toBe(409);
      expect((await errorOf(pending)).code).toBe("no_pending_plan");
    }
    const malformed = await send("GET", "/runs/not-a-uuid", { token });
    expect(malformed.status).toBe(400);
    expect((await errorOf(malformed)).issues?.[0]).toMatch(/^runId:/);
    const missing = await send("GET", "/runs/0d2f3c1e-3c5e-4d3c-9d55-6f1c3a529b10", { token });
    expect(missing.status).toBe(404);
  });

  it("lists the children of an Autopilot run", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, {
      missionId: "autopilot",
      input: { goal: "Audit acme.example and build the best assistant" },
    });
    const run = await getRun(token, created.id);
    expect(run.mission).toBe("autopilot");
    expect(Array.isArray(run.children)).toBe(true);
  });
});

describe("GET /api/v1/runs", () => {
  it("pages newest first with a cursor and filters by status", async () => {
    const { token } = await workspaceWithToken(app);
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) ids.push((await createRun(token, XRAY)).id);
    for (const id of ids) await waitFor(token, id, (run) => run.terminal);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor === null ? "?limit=2" : `?limit=2&cursor=${cursor}`;
      const response = await send("GET", `/runs${query}`, { token });
      expect(response.status).toBe(200);
      const page = RunListSchema.parse(await response.json());
      expect(page.data.length).toBeLessThanOrEqual(2);
      seen.push(...page.data.map((run) => run.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual([...ids].reverse());

    const completed = RunListSchema.parse(
      await (await send("GET", "/runs?status=completed", { token })).json(),
    );
    expect(completed.data.map((run) => run.id).sort()).toEqual([...ids].sort());
    expect(completed.data[0]).toMatchObject({
      mission: "company-xray",
      target: "acme.example",
      webUrl: `${TEST_ORIGIN}/runs/${completed.data[0]?.id ?? ""}`,
    });
    const failed = RunListSchema.parse(
      await (await send("GET", "/runs?status=failed", { token })).json(),
    );
    expect(failed).toEqual({ data: [], nextCursor: null });
  });

  it("rejects bad limits, forged cursors, unknown and repeated parameters", async () => {
    const { token } = await workspaceWithToken(app);
    const forged = Buffer.from(JSON.stringify(["2026-01-01", "x"])).toString("base64url");
    for (const query of [
      "?limit=0",
      "?limit=101",
      "?limit=abc",
      "?cursor=not-a-cursor",
      `?cursor=${forged}`,
      "?status=done",
      "?offset=3",
      "?limit=1&limit=2",
    ]) {
      const response = await send("GET", `/runs${query}`, { token });
      expect(response.status, query).toBe(400);
      expect((await errorOf(response)).code).toBe("invalid_request");
    }
  });

  it("lists only the token's workspace", async () => {
    const one = await workspaceWithToken(app);
    const two = await workspaceWithToken(app);
    const run = await createRun(one.token, XRAY);
    const other = RunListSchema.parse(
      await (await send("GET", "/runs", { token: two.token })).json(),
    );
    expect(other.data.map((entry) => entry.id)).not.toContain(run.id);
  });
});

describe("GET /api/v1/runs/:id/events", { timeout: 40_000 }, () => {
  it("pages JSON events with an after cursor until the log is exhausted", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, XRAY);
    await waitFor(token, created.id, (run) => run.terminal);
    const seqs: number[] = [];
    let after = 0;
    for (;;) {
      const response = await send("GET", `/runs/${created.id}/events?after=${after}&limit=7`, {
        token,
      });
      expect(response.status).toBe(200);
      const page = RunEventPageSchema.parse(await response.json());
      expect(page.terminal).toBe(true);
      expect(page.data.length).toBeLessThanOrEqual(7);
      seqs.push(...page.data.map((event) => event.seq));
      expect(page.nextAfter).toBe(page.data.at(-1)?.seq ?? after);
      after = page.nextAfter;
      if (!page.hasMore) break;
    }
    expect(seqs.length).toBeGreaterThan(7);
    expect(seqs).toEqual(seqs.map((_seq, index) => index + 1));
    const tail = RunEventPageSchema.parse(
      await (await send("GET", `/runs/${created.id}/events?after=${after}`, { token })).json(),
    );
    expect(tail).toEqual({ data: [], nextAfter: after, hasMore: false, terminal: true });
  });

  it("validates after and limit", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, XRAY);
    for (const query of ["?after=-1", "?limit=0", "?limit=501", "?after=x", "?before=3"]) {
      const response = await send("GET", `/runs/${created.id}/events${query}`, { token });
      expect(response.status, query).toBe(400);
    }
  });

  it("streams events over SSE, resumes from a sequence and ends with 204", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, XRAY);
    const sse = { accept: "text/event-stream" };
    const response = await send("GET", `/runs/${created.id}/events`, { token, headers: sse });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(/^req_/);
    if (response.body === null) throw new Error("no stream");
    const types: string[] = [];
    let last = 0;
    for await (const message of parseSse(response.body)) {
      if (message.event.startsWith("stream.")) continue;
      types.push(message.event);
      last = Number(message.id);
    }
    expect(types[0]).toBe("run.created");
    expect(types.at(-1)).toBe("run.completed");

    const resumed = await send("GET", `/runs/${created.id}/events?after=${last - 2}`, {
      token,
      headers: sse,
    });
    if (resumed.body === null) throw new Error("no stream");
    const replayed: number[] = [];
    for await (const message of parseSse(resumed.body))
      if (!message.event.startsWith("stream.")) replayed.push(Number(message.id));
    expect(replayed).toEqual([last - 1, last]);

    const finished = await send("GET", `/runs/${created.id}/events`, {
      token,
      headers: { ...sse, "last-event-id": String(last) },
    });
    expect(finished.status).toBe(204);
  });
});

describe("POST /api/v1/runs/:id/cancel", () => {
  it("cancels a waiting run once and then answers 409 run_finished", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, AUDIT);
    await waitFor(token, created.id, (run) => run.pendingPlan !== null);
    const response = await send("POST", `/runs/${created.id}/cancel`, { token });
    expect(response.status).toBe(200);
    const run = RunSchema.parse(await response.json());
    expect(run).toMatchObject({ status: "failed", terminal: true, error: { code: "cancelled" } });
    const again = await send("POST", `/runs/${created.id}/cancel`, { token });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("run_finished");
  });
});

describe("v1 artifacts", () => {
  it("lists references and fetches one artifact with its content", async () => {
    const { token } = await workspaceWithToken(app);
    const created = await createRun(token, XRAY);
    await waitFor(token, created.id, (run) => run.terminal);
    const listed = ArtifactListSchema.parse(
      await (await send("GET", `/runs/${created.id}/artifacts`, { token })).json(),
    );
    expect(listed.data.length).toBeGreaterThan(0);
    const brief = listed.data.find((artifact) => artifact.kind === "company-xray-brief");
    if (brief === undefined) throw new Error("the simulated run has no brief");
    expect(brief.version).toBeGreaterThan(1);
    const response = await send("GET", `/runs/${created.id}/artifacts/${brief.artifactId}`, {
      token,
    });
    expect(response.status).toBe(200);
    const artifact = ArtifactSchema.parse(await response.json());
    expect(artifact).toMatchObject({ artifactId: brief.artifactId, version: brief.version });
    expect(artifact.content).not.toBeNull();
    const missing = await send("GET", `/runs/${created.id}/artifacts/nope`, { token });
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).message).toContain("artifact");
  });
});

const ASSISTANT_ID = "6f1c3a52-3c5e-4d3c-9d55-0d2f3c1e9b10";

async function seedAssistant(workspace: Awaited<ReturnType<typeof workspaceWithToken>>) {
  const { runId } = await createRunRecord(app, workspace.session, {
    missionId: "build-agent",
    input: { url: "https://acme.example/", goal: "Answer support questions" },
    execution: "simulated",
  });
  const id = crypto.randomUUID();
  await appendEvent(
    app,
    { runId, workspaceId: workspace.session.workspaceId, userId: workspace.session.userId },
    {
      type: "artifact.created",
      payload: {
        artifactId: "assistant",
        kind: "assistant",
        title: "Acme helper",
        version: 1,
        content: {
          id,
          name: "Acme helper",
          url: "https://acme.example/",
          collection: `assistant-${id}`,
          goal: "Answer support questions",
          systemPrompt: "Answer from the sources only.",
          persona: "Helpful and brief.",
          scope: { covers: ["Support"], excludes: [] },
          refusalPolicy: "Decline when the sources do not say.",
          starterQuestions: ["How do I reset my password?"],
          corpusStats: {
            pages: 12,
            chunks: 80,
            flaggedChunks: 0,
            embeddedChunks: 0,
            tokens: 9_000,
            bytes: 40_000,
            skippedPages: 1,
          },
          retrieval: { mode: "full-text", rerank: false },
          modelChain: { answer: [], rerank: [] },
          prompts: { answer: 1 },
          passRate: 0.9,
          status: "ready",
        },
      },
    },
  );
  return { id, runId };
}

describe("v1 assistants", () => {
  it("lists the workspace's assistants", async () => {
    const workspace = await workspaceWithToken(app);
    const empty = AssistantListSchema.parse(
      await (await send("GET", "/assistants", { token: workspace.token })).json(),
    );
    expect(empty.data).toEqual([]);
    const seeded = await seedAssistant(workspace);
    const listed = AssistantListSchema.parse(
      await (await send("GET", "/assistants?limit=5", { token: workspace.token })).json(),
    );
    expect(listed.data).toEqual([
      expect.objectContaining({
        id: seeded.id,
        name: "Acme helper",
        status: "ready",
        passRate: 0.9,
        pages: 12,
        runId: seeded.runId,
        webUrl: `${TEST_ORIGIN}/agents/${seeded.id}`,
      }),
    ]);
    const bad = await send("GET", "/assistants?limit=500", { token: workspace.token });
    expect(bad.status).toBe(400);
  });

  it("answers a question as JSON and as an event stream", async () => {
    const workspace = await workspaceWithToken(app);
    const seeded = await seedAssistant(workspace);
    const response = await send("POST", `/assistants/${seeded.id}/chat`, {
      token: workspace.token,
      body: { question: "Do you ship?" },
    });
    expect(response.status).toBe(200);
    const answer = ChatAnswerSchema.parse(await response.json());
    expect(answer).toMatchObject({
      answer: "Answer to Do you ship? [1].",
      grounded: true,
      refused: false,
      refusal: null,
      citations: [{ index: 1, chunkId: "k1", url: "https://acme.example/a" }],
    });
    expect(JSON.stringify(answer)).not.toContain("retrieval");

    const stream = await send("POST", `/assistants/${seeded.id}/chat`, {
      token: workspace.token,
      body: { question: "Do you ship?" },
      headers: { accept: "text/event-stream" },
    });
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    expect(await stream.text()).toContain("event: delta\n");
  });

  it("validates the question, hides other workspaces' assistants and applies the quota", async () => {
    const workspace = await workspaceWithToken(app);
    const stranger = await workspaceWithToken(app);
    const seeded = await seedAssistant(workspace);
    const path = `/assistants/${seeded.id}/chat`;
    for (const body of [
      {},
      { question: "" },
      { question: "x".repeat(1_001) },
      { question: "q", history: "no" },
    ]) {
      const response = await send("POST", path, { token: workspace.token, body });
      expect(response.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    const hidden = await send("POST", path, { token: stranger.token, body: { question: "hi" } });
    expect(hidden.status).toBe(404);
    const unknown = await send("POST", `/assistants/${ASSISTANT_ID}/chat`, {
      token: workspace.token,
      body: { question: "hi" },
    });
    expect(unknown.status).toBe(404);

    const base = deps();
    const tight = {
      ...base,
      chat: { ...base.chat, limiter: createRateLimiter({ limit: 1, windowMs: 60_000 }) },
    };
    const ask = () =>
      send("POST", path, { token: workspace.token, body: { question: "hi" } }, tight);
    expect((await ask()).status).toBe(200);
    const refused = await ask();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("maps an unavailable model to 503 unavailable", async () => {
    const workspace = await workspaceWithToken(app);
    const seeded = await seedAssistant(workspace);
    const base = deps();
    const down: V1Deps = {
      ...base,
      chat: {
        ...base.chat,
        answer: async function* () {
          await Promise.resolve();
          yield { type: "refusal", reason: "unavailable", message: "No model is reachable." };
          yield {
            type: "done",
            answer: "",
            citations: [],
            grounded: false,
            refused: true,
            usage: { inputTokens: 0, outputTokens: 0 },
            retrieval: { mode: "full-text", candidates: 0, used: 0, reranked: false },
            durationMs: 1,
          };
        },
      },
    };
    const response = await send(
      "POST",
      `/assistants/${seeded.id}/chat`,
      { token: workspace.token, body: { question: "hi" } },
      down,
    );
    expect(response.status).toBe(503);
    expect((await errorOf(response)).code).toBe("unavailable");
  });
});

describe("v1 workspace isolation", () => {
  it("answers 404 to another workspace's token on every run operation", async () => {
    const owner = await workspaceWithToken(app);
    const intruder = await workspaceWithToken(app);
    const run = await createRun(owner.token, AUDIT);
    await waitFor(owner.token, run.id, (current) => current.pendingPlan !== null);
    const calls: ["GET" | "POST", string, Record<string, string>?][] = [
      ["GET", `/runs/${run.id}`],
      ["GET", `/runs/${run.id}/events`],
      ["GET", `/runs/${run.id}/events`, { accept: "text/event-stream" }],
      ["GET", `/runs/${run.id}/artifacts`],
      ["GET", `/runs/${run.id}/artifacts/audit`],
      ["POST", `/runs/${run.id}/cancel`],
      ["POST", `/runs/${run.id}/plan/approve`],
      ["POST", `/runs/${run.id}/plan/reject`],
    ];
    for (const [method, path, headers] of calls) {
      const response = await send(method, path, {
        token: intruder.token,
        ...(headers === undefined ? {} : { headers }),
      });
      expect(response.status, `${method} ${path}`).toBe(404);
      const body = JSON.stringify(await response.json());
      expect(body).not.toContain("acme");
    }
    const still = await getRun(owner.token, run.id);
    expect(still.status).toBe("awaiting_plan_approval");
    const child = await send("POST", "/runs", {
      token: intruder.token,
      body: {
        missionId: "build-agent",
        input: { url: "acme.example", goal: "Answer questions" },
        parentRunId: run.id,
      },
    });
    expect(child.status).toBe(400);
  });
});

describe("v1 idempotency", { timeout: 40_000 }, () => {
  const key = () => `key-${crypto.randomUUID()}`;

  it("replays the first response for a repeated key and creates one run", async () => {
    const { token } = await workspaceWithToken(app);
    const idempotencyKey = key();
    const headers = { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey };
    const first = await send("POST", "/runs", { token, body: XRAY, headers });
    expect(first.status).toBe(201);
    expect(first.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBeNull();
    const firstBody = await first.text();
    const second = await send("POST", "/runs", { token, body: XRAY, headers });
    expect(second.status).toBe(201);
    expect(second.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBe("true");
    expect(await second.text()).toBe(firstBody);
    expect(second.headers.get(REQUEST_ID_HEADER)).not.toBe(first.headers.get(REQUEST_ID_HEADER));
    const listed = RunListSchema.parse(await (await send("GET", "/runs", { token })).json());
    expect(listed.data).toHaveLength(1);
  });

  it("answers 422 when the key is reused with a different request", async () => {
    const { token } = await workspaceWithToken(app);
    const headers = { [IDEMPOTENCY_KEY_HEADER]: key() };
    expect((await send("POST", "/runs", { token, body: XRAY, headers })).status).toBe(201);
    const other = await send("POST", "/runs", { token, body: AUDIT, headers });
    expect(other.status).toBe(422);
    expect((await errorOf(other)).code).toBe("idempotency_key_reused");
    const run = await createRun(token, AUDIT);
    const elsewhere = await send("POST", `/runs/${run.id}/cancel`, { token, headers });
    expect(elsewhere.status).toBe(422);
  });

  it("rejects malformed keys before doing anything", async () => {
    const { token } = await workspaceWithToken(app);
    for (const bad of ["", "has space", "x".repeat(256), "café"]) {
      const response = await send("POST", "/runs", {
        token,
        body: XRAY,
        headers: { [IDEMPOTENCY_KEY_HEADER]: bad },
      });
      expect(response.status, bad.slice(0, 10)).toBe(400);
      expect((await errorOf(response)).code).toBe("invalid_idempotency_key");
    }
    const listed = RunListSchema.parse(await (await send("GET", "/runs", { token })).json());
    expect(listed.data).toEqual([]);
  });

  it("does not store failures: the key can be retried after a 4xx", async () => {
    const { token } = await workspaceWithToken(app);
    const headers = { [IDEMPOTENCY_KEY_HEADER]: key() };
    const body = { missionId: "company-xray", input: { url: "http://127.0.0.1/" } };
    const failed = await send("POST", "/runs", { token, body, headers });
    expect(failed.status).toBe(400);
    const again = await send("POST", "/runs", { token, body, headers });
    expect(again.status).toBe(400);
    expect(again.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBeNull();
  });

  it("lets only one of two concurrent requests with one key create the run", async () => {
    const { token } = await workspaceWithToken(app);
    const headers = { [IDEMPOTENCY_KEY_HEADER]: key() };
    const responses = await Promise.all(
      [0, 1, 2].map(() => send("POST", "/runs", { token, body: XRAY, headers })),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses.filter((status) => status === 201).length).toBeGreaterThanOrEqual(1);
    for (const response of responses) {
      if (response.status === 201) continue;
      expect(response.status).toBe(409);
      expect(response.headers.get("retry-after")).toBe("2");
      expect((await errorOf(response)).code).toBe("idempotency_in_progress");
    }
    const listed = RunListSchema.parse(await (await send("GET", "/runs", { token })).json());
    expect(listed.data).toHaveLength(1);
  });

  it("scopes keys to the workspace: the same key elsewhere is a new request", async () => {
    const one = await workspaceWithToken(app);
    const two = await workspaceWithToken(app);
    const headers = { [IDEMPOTENCY_KEY_HEADER]: key() };
    const first = await send("POST", "/runs", { token: one.token, body: XRAY, headers });
    const firstRun = RunSchema.parse(await first.json());
    const second = await send("POST", "/runs", { token: two.token, body: XRAY, headers });
    expect(second.status).toBe(201);
    expect(second.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBeNull();
    const secondRun = RunSchema.parse(await second.json());
    expect(secondRun.id).not.toBe(firstRun.id);
    expect((await send("GET", `/runs/${firstRun.id}`, { token: two.token })).status).toBe(404);
  });

  it("replays plan decisions and cancellations instead of answering 409", async () => {
    const { token } = await workspaceWithToken(app);
    const run = await createRun(token, AUDIT);
    await waitFor(token, run.id, (current) => current.pendingPlan !== null);
    const headers = { [IDEMPOTENCY_KEY_HEADER]: key() };
    const first = await send("POST", `/runs/${run.id}/cancel`, { token, headers });
    expect(first.status).toBe(200);
    const second = await send("POST", `/runs/${run.id}/cancel`, { token, headers });
    expect(second.status).toBe(200);
    expect(second.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBe("true");
  });

  it("refuses to combine a key with a streamed answer", async () => {
    const workspace = await workspaceWithToken(app);
    const seeded = await seedAssistant(workspace);
    const response = await send("POST", `/assistants/${seeded.id}/chat`, {
      token: workspace.token,
      body: { question: "hi" },
      headers: { accept: "text/event-stream", [IDEMPOTENCY_KEY_HEADER]: key() },
    });
    expect(response.status).toBe(400);
  });
});

describe("the unversioned routes", () => {
  it("still start runs for cookie sessions with their own response shape", async () => {
    const response = await handleCreateRun(
      new Request(`${TEST_ORIGIN}/api/runs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: TEST_ORIGIN,
          host: "delegate.example",
        },
        body: JSON.stringify(XRAY),
      }),
      testApiDeps(app, background),
    );
    expect(response.status).toBe(201);
    expect(Object.keys((await response.json()) as object)).toContain("runId");
  });
});

describe("v1 model credentials", () => {
  const KEY = ["sk-proj-", "abcd1234"].join("");
  const modelDeps = (
    env: Record<string, string | undefined> = { DELEGATE_BYOK: "1" },
    flags = { byok: true },
  ) => ({
    ...deps(),
    models: {
      env,
      flags,
      store: (database: typeof app) => ({
        app: database,
        box: createSecretBox(randomBytes(32)),
        fetchImpl: () =>
          Promise.resolve(new Response(JSON.stringify({ data: [{ id: "gpt-6.2-astra" }] }))),
      }),
    },
  });

  it("saves, lists, routes, tests and deletes a key with a token, never echoing it", async () => {
    const { token } = await workspaceWithToken(app);
    const using = modelDeps();
    const created = await send(
      "POST",
      "/model-credentials",
      { token, body: { providerId: "openai", label: "Work", values: { apiKey: KEY } } },
      using,
    );
    expect(created.status).toBe(201);
    const text = await created.text();
    expect(text).not.toContain(KEY);
    const { summary } = JSON.parse(text) as { summary: { id: string; keyTail: string } };
    expect(summary.keyTail).toBe("1234");
    const settings = await send(
      "PUT",
      "/model-credentials/settings",
      {
        token,
        body: {
          roles: {
            planner: [],
            worker: [{ credentialId: summary.id, model: "gpt-6.2-astra" }],
            fast: [],
          },
          fallbackToFree: false,
          useFreeModels: false,
          runCapUsd: 2,
          monthCapUsd: 20,
          unpricedTokenCap: 300000,
        },
      },
      using,
    );
    expect(settings.status).toBe(200);
    const listed = await send("GET", "/model-credentials", { token }, using);
    expect(await listed.json()).toMatchObject({
      roles: { worker: [{ credentialId: summary.id, model: "gpt-6.2-astra" }] },
    });
    const deleted = await send("DELETE", `/model-credentials/${summary.id}`, { token }, using);
    expect(await deleted.json()).toEqual({ deleted: true });
    expect(
      (await send("DELETE", `/model-credentials/${summary.id}`, { token }, using)).status,
    ).toBe(404);
  });

  it("keeps an effort per role and refuses a level the model does not take", async () => {
    const { token } = await workspaceWithToken(app);
    const using = modelDeps();
    const created = await send(
      "POST",
      "/model-credentials",
      { token, body: { providerId: "openai", label: "Work", values: { apiKey: KEY } } },
      using,
    );
    const { summary } = (await created.json()) as { summary: { id: string } };
    const body = (effort: string) => ({
      roles: {
        planner: [{ credentialId: summary.id, model: "gpt-6.2-astra", effort }],
        worker: [{ credentialId: summary.id, model: "gpt-6.2-astra", effort }],
        fast: [{ credentialId: summary.id, model: "gpt-6.2-astra", effort }],
      },
      fallbackToFree: false,
      useFreeModels: false,
      runCapUsd: 2,
      monthCapUsd: 20,
      unpricedTokenCap: 300000,
    });
    const set = await send(
      "PUT",
      "/model-credentials/settings",
      { token, body: body("low") },
      using,
    );
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({
      roles: { fast: [{ credentialId: summary.id, model: "gpt-6.2-astra", effort: "low" }] },
    });
    const refused = await send(
      "PUT",
      "/model-credentials/settings",
      { token, body: body("max") },
      using,
    );
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      error: { message: "GPT-6.2 Astra does not take the Max effort level." },
    });
    expect(
      (await send("PUT", "/model-credentials/settings", { token, body: body("turbo") }, using))
        .status,
    ).toBe(400);
  });

  it("answers an operator's writes with 403", async () => {
    const { database, memberToken: token } = await workspaceWithMember("operator");
    try {
      const using: V1Deps = {
        ...testV1Deps(database, background),
        models: { ...modelDeps().models },
      };
      const created = await send(
        "POST",
        "/model-credentials",
        { token, body: { providerId: "openai", label: "Viewer", values: { apiKey: KEY } } },
        using,
      );
      const settings = await send(
        "PUT",
        "/model-credentials/settings",
        {
          token,
          body: {
            roles: { planner: [], worker: [], fast: [] },
            fallbackToFree: false,
            useFreeModels: true,
            runCapUsd: 2,
            monthCapUsd: 20,
            unpricedTokenCap: 300000,
          },
        },
        using,
      );
      expect([created.status, settings.status]).toEqual([403, 403]);
      expect(await errorOf(settings)).toMatchObject({ code: "forbidden" });
    } finally {
      await database.close();
    }
  });

  it("answers 404 while the flag is off", async () => {
    const { token } = await workspaceWithToken(app);
    const response = await send(
      "GET",
      "/model-credentials",
      { token },
      modelDeps({ NODE_ENV: "production" }, { byok: false }),
    );
    expect(response.status).toBe(404);
  });
});

describe("v1 Studio and embeds", { timeout: 40_000 }, () => {
  const STUDIO_ENV = {
    NODE_ENV: "development",
    DELEGATE_STUDIO: "1",
    STUDIO_PUBLIC_ORIGIN: "http://127.0.0.1:3100",
  };
  const STUDIO_OFF = { NODE_ENV: "production", DELEGATE_STUDIO: "0" };
  const SITE = "https://shop.example.com";
  const PROMPT = "A landing page for Paws on the Aire, my dog-walking business in Leeds";

  const held: (() => void)[] = [];

  function release(): void {
    for (const finish of held.splice(0)) finish();
  }

  afterEach(release);

  function recording(): { runner: MissionRunner; calls: MissionRunArgs[] } {
    const calls: MissionRunArgs[] = [];
    return {
      calls,
      runner: (args) => {
        calls.push(args);
        return new Promise((resolve) => {
          held.push(() => {
            resolve({ status: "completed" });
          });
        });
      },
    };
  }

  function studioDeps(
    env: Record<string, string | undefined> = STUDIO_ENV,
    dns: Record<string, string[]> = { "app.example.com": ["93.184.216.34"] },
  ): V1Deps & { calls: MissionRunArgs[] } {
    const { runner, calls } = recording();
    const compiler = createFakeCompiler();
    return {
      ...deps({
        api: {
          runner: () => ({ execution: "live", run: runner }),
          studio: (target, ctx) => studioMissionDeps(target, ctx, env),
          studioEmbed: (target, ctx) => {
            const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
            return Promise.resolve({
              origin: studioPublicOrigin(TEST_ORIGIN, env),
              embeds: embedStore(target, session),
              scanner: createFakeEmbedScanner(),
              files: createEmbedFileCollector({
                studio: createDbStudioStore(target.db, session),
                compiler,
              }),
              approvals: embedApprovalDesk(target, ctx),
            });
          },
        },
      }),
      studio: { env, resolveDns: (host) => Promise.resolve(dns[host] ?? []) },
      calls,
    };
  }

  async function build(token: string, using: V1Deps, headers: Record<string, string> = {}) {
    const response = await send(
      "POST",
      "/studio/projects",
      { token, body: { prompt: PROMPT }, headers },
      using,
    );
    expect(response.status, await response.clone().text()).toBe(202);
    return StudioStartedSchema.parse(await response.json());
  }

  it("answers 401 without a token and 404 not_found while Studio is off", async () => {
    const anonymous = await send("POST", "/studio/projects", { body: { prompt: PROMPT } });
    expect(anonymous.status).toBe(401);
    expect((await errorOf(anonymous)).code).toBe("unauthorized");
    const { token } = await workspaceWithToken(app);
    const off = await send(
      "POST",
      "/studio/projects",
      { token, body: { prompt: PROMPT } },
      studioDeps(STUDIO_OFF),
    );
    expect(off.status).toBe(404);
    expect((await errorOf(off)).code).toBe("not_found");
  });

  it("starts a kit build with 202 and replays it for a repeated Idempotency-Key", async () => {
    const { token, session } = await workspaceWithToken(app);
    const using = studioDeps();
    const headers = { [IDEMPOTENCY_KEY_HEADER]: `studio-${crypto.randomUUID()}` };
    const first = await send(
      "POST",
      "/studio/projects",
      { token, body: { prompt: PROMPT }, headers },
      using,
    );
    expect(first.status).toBe(202);
    const body = await first.text();
    const started = StudioStartedSchema.parse(JSON.parse(body));
    expect(started).toMatchObject({
      tier: "kit",
      studioUrl: `${TEST_ORIGIN}/studio/${started.projectId}`,
      runUrl: `${TEST_ORIGIN}/runs/${started.runId}`,
    });
    const again = await send(
      "POST",
      "/studio/projects",
      { token, body: { prompt: PROMPT }, headers },
      using,
    );
    expect(again.status).toBe(202);
    expect(again.headers.get(IDEMPOTENCY_REPLAYED_HEADER)).toBe("true");
    expect(await again.text()).toBe(body);
    await expect.poll(() => using.calls.length).toBe(1);
    expect(using.calls[0]).toMatchObject({
      missionId: "studio",
      runId: started.runId,
      scope: { workspaceId: session.workspaceId },
    });
  });

  it("validates the build request against the contract", async () => {
    const { token } = await workspaceWithToken(app);
    const using = studioDeps();
    for (const body of [{ prompt: "x" }, { prompt: PROMPT, templateId: "vite-react" }, {}]) {
      const response = await send("POST", "/studio/projects", { token, body }, using);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await errorOf(response)).code).toBe("invalid_request");
    }
  });

  it("reads the project, its versions and the files of its head version", async () => {
    const { token } = await workspaceWithToken(app);
    const using = studioDeps();
    const started = await build(token, using);
    const project = await send("GET", `/studio/projects/${started.projectId}`, { token }, using);
    expect(project.status).toBe(200);
    const view = StudioProjectSchema.parse(await project.json());
    expect(view).toMatchObject({ id: started.projectId, tier: "kit", templateId: null });
    expect(view.head?.id).toBe(view.headVersionId);
    const versions = StudioVersionListSchema.parse(
      await (
        await send("GET", `/studio/projects/${started.projectId}/versions`, { token }, using)
      ).json(),
    );
    expect(versions.data.map((version) => version.id)).toContain(view.headVersionId);
    const files = await send(
      "GET",
      `/studio/projects/${started.projectId}/files`,
      { token },
      using,
    );
    expect(files.status).toBe(200);
    const listed = StudioFilesSchema.parse(await files.json());
    expect(listed.versionId).toBe(view.headVersionId);
    expect(listed.files.some((file) => file.path === "index.html")).toBe(true);
    const stranger = await workspaceWithToken(app);
    for (const path of ["", "/versions", "/files", "/embeds"]) {
      const hidden = await send(
        "GET",
        `/studio/projects/${started.projectId}${path}`,
        { token: stranger.token },
        using,
      );
      expect(hidden.status, path).toBe(404);
    }
  });

  it("starts a change from the head version and refuses one while a build runs", async () => {
    const { token } = await workspaceWithToken(app);
    const using = studioDeps();
    const started = await build(token, using);
    const busy = await send(
      "POST",
      `/studio/projects/${started.projectId}/changes`,
      { token, body: { prompt: "Make the headline bigger" } },
      using,
    );
    expect(busy.status).toBe(409);
    expect((await errorOf(busy)).code).toBe("conflict");
    await expect.poll(() => held.length).toBe(1);
    release();
    await waitFor(token, started.runId, (run) => run.terminal);
    const changed = await send(
      "POST",
      `/studio/projects/${started.projectId}/changes`,
      { token, body: { prompt: "Make the headline bigger" } },
      using,
    );
    expect(changed.status, await changed.clone().text()).toBe(202);
    expect(StudioStartedSchema.parse(await changed.json()).projectId).toBe(started.projectId);
  });

  async function seedCheckedVersion(session: { userId: string; workspaceId: string }) {
    const projectId = crypto.randomUUID();
    await withTenant(app.db, session.userId, (tx) =>
      tx.insert(studioProjects).values({
        id: projectId,
        workspaceId: session.workspaceId,
        name: "Paws of Leeds",
        archetype: "landing",
      }),
    );
    const spec = ProjectSpecSchema.parse(JSON.parse(JSON.stringify(sampleSpec(projectId))));
    const compiled = createFakeCompiler().compile(spec, "preview");
    if (!compiled.ok) throw new Error("fixture does not compile");
    const versionId = await withTenant(app.db, session.userId, async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({ workspaceId: session.workspaceId, mission: "studio", input: {} })
        .returning({ id: runs.id });
      const [version] = await tx
        .insert(studioVersions)
        .values({
          projectId,
          workspaceId: session.workspaceId,
          number: 0,
          runId: run?.id ?? "",
          label: "First version",
          spec,
          specHash: compiled.manifest.specHash,
          outputHash: compiled.manifest.outputHash,
          kitVersion: compiled.manifest.kitVersion,
          mode: "fallback",
          status: "checked",
          blocks: fillCounts(spec),
        })
        .returning({ id: studioVersions.id });
      return version?.id ?? "";
    });
    return { projectId, versionId };
  }

  it("refuses to embed a project whose head is still the scaffold", async () => {
    const { token } = await workspaceWithToken(app);
    const using = studioDeps();
    const started = await build(token, using);
    const refused = await send(
      "POST",
      `/studio/projects/${started.projectId}/embeds`,
      { token, body: { origins: [SITE] } },
      using,
    );
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe("conflict");
  });

  it("creates, lists, re-lists and revokes an embed of a checked version", async () => {
    const { token, session } = await workspaceWithToken(app);
    const using = studioDeps();
    const seeded = await seedCheckedVersion(session);
    const started = { projectId: seeded.projectId };
    const created = await send(
      "POST",
      `/studio/projects/${started.projectId}/embeds`,
      { token, body: { versionId: seeded.versionId, origins: [`${SITE.toUpperCase()}/`] } },
      using,
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const embed = EmbedResourceSchema.parse(await created.json());
    expect(embed).toMatchObject({
      projectId: started.projectId,
      kind: "static",
      status: "pending",
      origins: [SITE],
      url: null,
      snippet: `<script src="${STUDIO_ENV.STUDIO_PUBLIC_ORIGIN}/embed.js" data-embed="${embed.id}" async></script>`,
    });
    expect(embed.runId).toBeDefined();
    await expect
      .poll(() => using.calls.some((call) => call.missionId === "studio-embed"))
      .toBe(true);
    const listed = EmbedListSchema.parse(
      await (
        await send("GET", `/studio/projects/${started.projectId}/embeds`, { token }, using)
      ).json(),
    );
    expect(listed.data.map((entry) => entry.id)).toEqual([embed.id]);
    const tooMany = await send(
      "PATCH",
      `/embeds/${embed.id}`,
      {
        token,
        body: { origins: Array.from({ length: 11 }, (_, i) => `https://s${String(i)}.example`) },
      },
      using,
    );
    expect(tooMany.status).toBe(400);
    expect((await errorOf(tooMany)).issues?.some((issue) => issue.startsWith("origins"))).toBe(
      true,
    );
    const moved = await send(
      "PATCH",
      `/embeds/${embed.id}`,
      { token, body: { origins: ["https://other.example.com"] } },
      using,
    );
    expect(EmbedResourceSchema.parse(await moved.json()).origins).toEqual([
      "https://other.example.com",
    ]);
    const stranger = await workspaceWithToken(app);
    const foreign = await send("DELETE", `/embeds/${embed.id}`, { token: stranger.token }, using);
    expect(foreign.status).toBe(404);
    expect((await errorOf(foreign)).code).toBe("not_found");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const revoked = await send("DELETE", `/embeds/${embed.id}`, { token }, using);
      expect(revoked.status).toBe(200);
      expect(EmbedResourceSchema.parse(await revoked.json()).status).toBe("revoked");
    }
    const after = await send(
      "PATCH",
      `/embeds/${embed.id}`,
      { token, body: { origins: [SITE] } },
      using,
    );
    expect(after.status).toBe(409);
    expect((await errorOf(after)).code).toBe("embed_revoked");
  });

  async function seedNextVersion(
    session: { userId: string; workspaceId: string },
    projectId: string,
  ): Promise<string> {
    const sample = sampleSpec(projectId);
    const hero = sample.pages[0]?.blocks[0];
    if (hero === undefined) throw new Error("the sample spec has no hero");
    hero.slots = { ...hero.slots, headline: "Walks across Leeds" };
    const spec = ProjectSpecSchema.parse(JSON.parse(JSON.stringify(sample)));
    const compiled = createFakeCompiler().compile(spec, "preview");
    if (!compiled.ok) throw new Error("fixture does not compile");
    return withTenant(app.db, session.userId, async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({ workspaceId: session.workspaceId, mission: "studio", input: {} })
        .returning({ id: runs.id });
      const [version] = await tx
        .insert(studioVersions)
        .values({
          projectId,
          workspaceId: session.workspaceId,
          number: 1,
          runId: run?.id ?? "",
          label: "Second version",
          spec,
          specHash: compiled.manifest.specHash,
          outputHash: compiled.manifest.outputHash,
          kitVersion: compiled.manifest.kitVersion,
          mode: "fallback",
          status: "checked",
          blocks: fillCounts(spec),
        })
        .returning({ id: studioVersions.id });
      return version?.id ?? "";
    });
  }

  it("updates an embed to another version, the head when none is named, after the last check ends", async () => {
    const { token, session } = await workspaceWithToken(app);
    const using = studioDeps();
    const seeded = await seedCheckedVersion(session);
    const created = await send(
      "POST",
      `/studio/projects/${seeded.projectId}/embeds`,
      { token, body: { versionId: seeded.versionId, origins: [SITE] } },
      using,
    );
    const embed = EmbedResourceSchema.parse(await created.json());
    const busy = await send("POST", `/embeds/${embed.id}/activation`, { token, body: {} }, using);
    expect(busy.status).toBe(409);
    expect((await errorOf(busy)).code).toBe("conflict");
    await appendEvent(
      app,
      { runId: embed.runId ?? "", workspaceId: session.workspaceId, userId: session.userId },
      { type: "run.failed", payload: { error: { code: "embed_busy", message: "Busy" } } },
    );
    const next = await seedNextVersion(session, seeded.projectId);
    const updated = await send(
      "POST",
      `/embeds/${embed.id}/activation`,
      { token, body: {} },
      using,
    );
    expect(updated.status, await updated.clone().text()).toBe(202);
    const resource = EmbedResourceSchema.parse(await updated.json());
    expect(resource).toMatchObject({ id: embed.id, status: "pending" });
    expect(resource.activation).toMatchObject({ versionId: next, state: "scanning" });
    expect(resource.runId).toBe(resource.activation?.runId);
    expect(resource.runId).not.toBe(embed.runId);
    await expect
      .poll(() =>
        using.calls.some(
          (call) =>
            call.missionId === "studio-embed" &&
            JSON.stringify(call.input) === JSON.stringify({ embedId: embed.id, versionId: next }),
        ),
      )
      .toBe(true);
    const unknown = await send(
      "POST",
      `/embeds/${embed.id}/activation`,
      { token, body: { versionId: crypto.randomUUID() } },
      using,
    );
    expect(unknown.status).toBe(404);
    const stranger = await workspaceWithToken(app);
    const foreign = await send(
      "POST",
      `/embeds/${embed.id}/activation`,
      { token: stranger.token, body: {} },
      using,
    );
    expect(foreign.status).toBe(404);
  });

  it("maps deployment refusals to their own codes", async () => {
    const { token } = await workspaceWithToken(app);
    const using = studioDeps(STUDIO_ENV, { "internal.example.com": ["10.0.0.1"] });
    const started = await build(token, using);
    const unconfirmed = await send(
      "POST",
      `/studio/projects/${started.projectId}/embeds`,
      { token, body: { deploymentUrl: "https://internal.example.com", origins: [SITE] } },
      using,
    );
    expect(unconfirmed.status).toBe(400);
    expect((await errorOf(unconfirmed)).issues?.some((issue) => issue.startsWith("confirm"))).toBe(
      true,
    );
    const privateUrl = await send(
      "POST",
      `/studio/projects/${started.projectId}/embeds`,
      {
        token,
        body: { deploymentUrl: "https://internal.example.com", origins: [SITE], confirm: true },
      },
      using,
    );
    expect(privateUrl.status).toBe(422);
    expect((await errorOf(privateUrl)).code).toBe("deployment_url_private");
  });
});
