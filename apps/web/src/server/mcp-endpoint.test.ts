import { AgentSpecSchema } from "@delegate/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { INTEROP } from "@/flags";

import { type ApiDeps, handleCreateRun, handleGetRun, handleListRuns } from "./api";
import { createApiToken, revokeApiToken } from "./api-tokens";
import { type AppDatabase, createPgliteAppDatabase } from "./db";
import { agentStore } from "./agents/store";
import { createFakeRunner } from "./fake-runner";
import { handleMcp } from "./mcp-endpoint";
import { createRunRegistry } from "./run-registry";
import { createRateLimiter, resolveGuest } from "./session";

const ORIGIN = "https://delegate.example";
const secret = "s".repeat(32);

let app: AppDatabase;
const background: Promise<void>[] = [];

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await Promise.allSettled(background);
  await app.close();
});

function deps(): ApiDeps {
  return {
    app: () => Promise.resolve(app),
    secret: () => secret,
    guestLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    ipLimiter: createRateLimiter({ limit: 50, windowMs: 3_600_000 }),
    registry: createRunRegistry(),
    runner: () => ({ execution: "simulated", run: createFakeRunner({ delayMs: 0 }) }),
    schedule: (task) => {
      background.push(task());
    },
    production: false,
  };
}

async function workspaceToken() {
  const { session } = await resolveGuest(app, undefined, secret);
  const { token, listing } = await createApiToken(app, session, "claude-code");
  return { session, token, tokenId: listing.id };
}

let rpcId = 0;

function rpc(method: string, params: unknown, token: string | null) {
  rpcId += 1;
  return new Request(`${ORIGIN}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
  });
}

const ToolResponse = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

async function callTool(token: string, name: string, args: Record<string, unknown>) {
  const response = await handleMcp(rpc("tools/call", { name, arguments: args }, token), deps());
  expect(response.status).toBe(200);
  const body = ToolResponse.parse(await response.json());
  return {
    isError: body.result.isError === true,
    text: body.result.content[0]?.text ?? "",
    json: () => JSON.parse(body.result.content[0]?.text ?? "null") as Record<string, unknown>,
  };
}

describe("/api/mcp auth", () => {
  it("rejects requests without a token", async () => {
    const response = await handleMcp(rpc("tools/list", {}, null), deps());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/);
  });

  it("rejects malformed, unknown and revoked tokens", async () => {
    const { session, token, tokenId } = await workspaceToken();
    for (const bad of ["nope", `${token.slice(0, -2)}xx`]) {
      expect((await handleMcp(rpc("tools/list", {}, bad), deps())).status).toBe(401);
    }
    expect((await handleMcp(rpc("tools/list", {}, token), deps())).status).toBe(200);
    expect(await revokeApiToken(app, session, tokenId)).toBe(true);
    expect((await handleMcp(rpc("tools/list", {}, token), deps())).status).toBe(401);
  });

  it("refuses GET with 405", async () => {
    const { token } = await workspaceToken();
    const response = await handleMcp(
      new Request(`${ORIGIN}/api/mcp`, { headers: { authorization: `Bearer ${token}` } }),
      deps(),
    );
    expect(response.status).toBe(405);
  });

  it("rate limits per token", async () => {
    const { token } = await workspaceToken();
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    expect((await handleMcp(rpc("tools/list", {}, token), deps(), limiter)).status).toBe(200);
    expect((await handleMcp(rpc("tools/list", {}, token), deps(), limiter)).status).toBe(429);
  });
});

describe("/api/mcp tools", { timeout: 30_000 }, () => {
  it("starts a mission, approves its plan and returns the deliverable", async () => {
    const { token } = await workspaceToken();
    const started = await callTool(token, "start_mission", {
      missionId: "automation-audit",
      input: { url: "acme.example" },
    });
    expect(started.isError).toBe(false);
    const runId = z.uuid().parse(started.json().runId);
    expect(started.json().webUrl).toBe(`${ORIGIN}/runs/${runId}`);

    let waiting = await callTool(token, "wait_for_run", { runId, timeoutSeconds: 20 });
    expect(waiting.json()).toMatchObject({ status: "awaiting_plan_approval" });
    expect(waiting.json().pendingPlan).not.toBeNull();

    const approved = await callTool(token, "approve_plan", { runId });
    expect(approved.json()).toEqual({ decision: "approved" });

    waiting = await callTool(token, "wait_for_run", { runId, timeoutSeconds: 20 });
    expect(waiting.json()).toMatchObject({ status: "completed", terminal: true });
    expect(waiting.json().deliverable).toMatchObject({ kind: "automation-audit" });

    const listed = await callTool(token, "list_runs", {});
    expect(JSON.stringify(listed.json())).toContain(runId);
  });

  it("cannot see another workspace's runs", async () => {
    const owner = await workspaceToken();
    const stranger = await workspaceToken();
    const started = await callTool(owner.token, "start_mission", {
      missionId: "company-xray",
      input: { url: "acme.example" },
    });
    const runId = z.uuid().parse(started.json().runId);
    const seen = await callTool(stranger.token, "get_run", { runId });
    expect(seen.isError).toBe(true);
    const decided = await callTool(stranger.token, "approve_plan", { runId });
    expect(decided.isError).toBe(true);
  });

  it("returns validation problems as tool errors", async () => {
    const { token } = await workspaceToken();
    const result = await callTool(token, "start_mission", {
      missionId: "no-such-mission",
      input: { url: "acme.example" },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not valid/);
  });
});

describe("REST with a bearer token", () => {
  it("creates, reads and lists runs without a cookie or same-origin header", async () => {
    const { token } = await workspaceToken();
    const created = await handleCreateRun(
      new Request(`${ORIGIN}/api/runs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          origin: "https://elsewhere.example",
        },
        body: JSON.stringify({ missionId: "company-xray", input: { url: "acme.example" } }),
      }),
      deps(),
    );
    expect(created.status).toBe(201);
    expect(created.headers.get("set-cookie")).toBeNull();
    const { runId } = z.object({ runId: z.uuid() }).parse(await created.json());
    const read = await handleGetRun(
      new Request(`${ORIGIN}/api/runs/${runId}?view=1`, {
        headers: { authorization: `Bearer ${token}` },
      }),
      runId,
      deps(),
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ view: { id: runId, mission: "company-xray" } });
    const listed = await handleListRuns(
      new Request(`${ORIGIN}/api/runs`, { headers: { authorization: `Bearer ${token}` } }),
      deps(),
    );
    expect(JSON.stringify(await listed.json())).toContain(runId);
  });

  it("answers 401 for a bad bearer token instead of creating a guest", async () => {
    const response = await handleCreateRun(
      new Request(`${ORIGIN}/api/runs`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer dlg_nope" },
        body: JSON.stringify({ missionId: "company-xray", input: { url: "acme.example" } }),
      }),
      deps(),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("/api/mcp autopilot", () => {
  it("starts an Autopilot run and get_run includes its children", async () => {
    const { token } = await workspaceToken();
    const started = await callTool(token, "start_autopilot", {
      goal: "Cut support load at acme.example",
      url: "acme.example",
    });
    expect(started.isError).toBe(false);
    const runId = z.object({ runId: z.uuid() }).parse(started.json()).runId;
    for (let round = 0; round < 5; round += 1) await Promise.allSettled(background);
    const run = (await callTool(token, "get_run", { runId })).json();
    expect(run).toMatchObject({
      mission: "autopilot",
      status: "failed",
      terminal: true,
      error: { code: "autopilot_child_failed" },
      deliverable: { kind: "autopilot-report" },
      children: [
        {
          nodeId: "brief",
          missionId: "custom-goal",
          status: "failed",
          webUrl: expect.stringMatching(/^https:\/\/delegate\.example\/runs\//) as unknown,
        },
      ],
    });
  });
});

describe("/api/mcp saved agents and the 2026-07-28 revision", () => {
  const ON = { env: { DELEGATE_INTEROP: "1", NODE_ENV: "test" } };

  function modern(
    method: string,
    params: Record<string, unknown>,
    token: string,
    capabilities: Record<string, unknown> = {},
  ) {
    rpcId += 1;
    return new Request(`${ORIGIN}/api/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": method,
        ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": capabilities,
          },
        },
      }),
    });
  }

  const Listed = z.object({
    result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
  });

  async function names(response: Response): Promise<string[]> {
    expect(response.status).toBe(200);
    return Listed.parse(await response.json()).result.tools.map((tool) => tool.name);
  }

  it("lists saved agents as tools for the token's workspace only, on both revisions", async () => {
    const a = await workspaceToken();
    const b = await workspaceToken();
    await agentStore(app, a.session).create(
      AgentSpecSchema.parse({
        name: "Ticket sorter",
        slug: "ticket-sorter",
        description: "Sorts support tickets.",
        instructions: "Sort the tickets by urgency.",
        roles: { main: "worker" },
        tools: [],
        knowledge: [],
        triggers: [{ kind: "manual" }],
        evals: [],
        approvals: { sideEffects: "ask" },
      }),
    );
    const limiter = createRateLimiter({ limit: 100, windowMs: 3_600_000 });
    const legacyA = await names(
      await handleMcp(rpc("tools/list", {}, a.token), deps(), limiter, ON),
    );
    const modernA = await names(
      await handleMcp(modern("tools/list", {}, a.token), deps(), limiter, ON),
    );
    expect(legacyA).toContain("agent_ticket-sorter");
    expect([...modernA].sort()).toEqual([...legacyA].sort());
    const legacyB = await names(
      await handleMcp(rpc("tools/list", {}, b.token), deps(), limiter, ON),
    );
    expect(legacyB).not.toContain("agent_ticket-sorter");
    const offA = await names(
      await handleMcp(rpc("tools/list", {}, a.token), deps(), limiter, {
        env: {},
        flags: { ...INTEROP, agentBuilder: false },
      }),
    );
    expect(offA).not.toContain("agent_ticket-sorter");
    const called = await handleMcp(
      modern(
        "tools/call",
        { name: "agent_ticket-sorter", arguments: { message: "Sort today's" } },
        a.token,
      ),
      deps(),
      limiter,
      ON,
    );
    const result = z
      .object({ result: z.object({ content: z.array(z.object({ text: z.string() })) }) })
      .parse(await called.json());
    const started = JSON.parse(result.result.content[0]?.text ?? "{}") as { runId?: string };
    expect(started.runId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("runs a mission as an MCP task: the task id is the run id, and tasks/cancel cancels it", async () => {
    const { token } = await workspaceToken();
    const limiter = createRateLimiter({ limit: 100, windowMs: 3_600_000 });
    const using = deps();
    const tasks = { extensions: { "io.modelcontextprotocol/tasks": {} } };
    const Result = z.object({ result: z.record(z.string(), z.unknown()) });
    const created = Result.parse(
      await (
        await handleMcp(
          modern(
            "tools/call",
            {
              name: "start_mission",
              arguments: { missionId: "automation-audit", input: { url: "acme.example" } },
            },
            token,
            tasks,
          ),
          using,
          limiter,
          ON,
        )
      ).json(),
    ).result;
    expect(created.resultType).toBe("task");
    const runId = String(created.taskId);
    const read = Result.parse(
      await (
        await handleMcp(modern("tasks/get", { taskId: runId }, token, tasks), using, limiter, ON)
      ).json(),
    ).result;
    expect(read.taskId).toBe(runId);
    expect(["working", "input_required"]).toContain(read.status);
    const cancelled = Result.parse(
      await (
        await handleMcp(modern("tasks/cancel", { taskId: runId }, token, tasks), using, limiter, ON)
      ).json(),
    ).result;
    expect(cancelled).toMatchObject({ taskId: runId, status: "cancelled" });
    const other = await workspaceToken();
    const elsewhere = await handleMcp(
      modern("tasks/get", { taskId: runId }, other.token, tasks),
      using,
      limiter,
      ON,
    );
    const body = z.object({ error: z.object({ code: z.number() }) }).parse(await elsewhere.json());
    expect(body.error.code).toBe(-32602);
  });
});
