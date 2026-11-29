import { AgentSpecSchema, type AgentSpec, CustomAgentInputSchema } from "@delegate/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { INTEROP } from "@/flags";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { getRunRecord } from "../runs";
import { createRateLimiter, type RateLimiter } from "../session";
import { createBackground, TEST_ORIGIN, testApiDeps, workspaceWithToken } from "../v1/testing";
import { handleCreateAgent, handleRotateWebhookToken, type InteropSwitch } from "./api";
import { agentStore } from "./store";
import { AGENT_HOOK_RUNS_PER_HOUR, handleAgentHook, type HookDeps } from "./hooks";
import { recordingQueue } from "../flows/testing";
import { fireAgentTick, runDueScheduledAgents, withScheduledAgents } from "./schedule";

const ON: InteropSwitch = { env: { DELEGATE_INTEROP: "1", NODE_ENV: "test" } };

let app: AppDatabase;
const background = createBackground();

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await background.stop();
  await app.close();
});

function spec(slug: string, overrides: Partial<AgentSpec> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    name: `Agent ${slug}`,
    slug,
    instructions: "Summarise what the message asks for in one line.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [{ kind: "manual" }, { kind: "webhook" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    ...overrides,
  });
}

function recorder(seen: MissionRunArgs[]): MissionRunner {
  return async (args) => {
    seen.push(args);
    await args.emit({ type: "run.completed", payload: { summary: "done" } });
    return { status: "completed" };
  };
}

function hookDeps(seen: MissionRunArgs[] = [], triggers?: RateLimiter): HookDeps {
  return {
    api: testApiDeps(app, background, {
      runner: () => ({ execution: "live", run: recorder(seen) }),
      ...(triggers === undefined
        ? {}
        : {
            agentLimits: {
              changes: createRateLimiter({ limit: 500, windowMs: 3_600_000 }),
              triggers,
            },
          }),
    }),
    ...ON,
    hookLimiter: createRateLimiter({ limit: AGENT_HOOK_RUNS_PER_HOUR, windowMs: 3_600_000 }),
  };
}

function hook(agentId: string, token: string, body: unknown = { message: "New order #1042" }) {
  return new Request(`${TEST_ORIGIN}/api/hooks/agents/${agentId}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function agentWithToken(slug: string, overrides: Partial<AgentSpec> = {}) {
  const { session, token: apiToken } = await workspaceWithToken(app, slug);
  const store = agentStore(app, session);
  const agent = await store.create(spec(slug, overrides));
  const token = await store.rotateWebhookToken(agent.id);
  return { session, agent, token, apiToken };
}

describe("webhook trigger", () => {
  it("accepts the agent's token and starts a run", async () => {
    const seen: MissionRunArgs[] = [];
    const { agent, token, session } = await agentWithToken("hooked");
    const response = await handleAgentHook(hook(agent.id, token), agent.id, hookDeps(seen));
    expect(response.status).toBe(202);
    const body = (await response.json()) as { runId: string; url: string };
    expect(body.url).toBe(`${TEST_ORIGIN}/runs/${body.runId}`);
    await background.settle();
    const input = CustomAgentInputSchema.parse(seen[0]?.input);
    expect(input.agentId).toBe(agent.id);
    expect(input.message).toBe("New order #1042");
    expect(input.specHash).toBe(agent.specHash);
    const record = await getRunRecord(app, session.userId, body.runId);
    expect(record?.mission).toBe("custom-agent");
  });

  it("rejects a dlg_ API token on the hook route", async () => {
    const { agent, apiToken } = await agentWithToken("api-token-refused");
    const response = await handleAgentHook(hook(agent.id, apiToken), agent.id, hookDeps());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("refuses another agent's token, a missing token and an agent without the webhook trigger", async () => {
    const first = await agentWithToken("first-hook");
    const second = await agentWithToken("second-hook");
    expect(
      (await handleAgentHook(hook(second.agent.id, first.token), second.agent.id, hookDeps()))
        .status,
    ).toBe(401);
    const bare = new Request(`${TEST_ORIGIN}/api/hooks/agents/${first.agent.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hi" }),
    });
    expect((await handleAgentHook(bare, first.agent.id, hookDeps())).status).toBe(401);
    const manual = await agentWithToken("manual-only", { triggers: [{ kind: "manual" }] });
    expect(
      (await handleAgentHook(hook(manual.agent.id, manual.token), manual.agent.id, hookDeps()))
        .status,
    ).toBe(404);
  });

  it("refuses a message over 8,000 characters", async () => {
    const { agent, token } = await agentWithToken("long-message");
    const response = await handleAgentHook(
      hook(agent.id, token, { message: "x".repeat(8_001) }),
      agent.id,
      hookDeps(),
    );
    expect(response.status).toBe(400);
  });

  it("rate-limits a hook to 60 runs an hour per agent", async () => {
    const { agent, token } = await agentWithToken("busy-hook");
    const deps = hookDeps();
    for (let index = 0; index < AGENT_HOOK_RUNS_PER_HOUR; index += 1) {
      const response = await handleAgentHook(hook(agent.id, token), agent.id, deps);
      expect(response.status, `run ${String(index + 1)}`).toBe(202);
    }
    const refused = await handleAgentHook(hook(agent.id, token), agent.id, deps);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await refused.json()) as { error: { message: string } };
    expect(body.error.message).toBe("Busy right now, try again in a minute.");
    await background.settle();
  });

  it("hooks of every agent in a workspace share one hourly ceiling", async () => {
    const { session, agent, token } = await agentWithToken("shared-a");
    const store = agentStore(app, session);
    const second = await store.create(spec("shared-b"));
    const secondToken = await store.rotateWebhookToken(second.id);
    const deps = hookDeps([], createRateLimiter({ limit: 3, windowMs: 3_600_000 }));
    expect((await handleAgentHook(hook(agent.id, token), agent.id, deps)).status).toBe(202);
    expect((await handleAgentHook(hook(agent.id, token), agent.id, deps)).status).toBe(202);
    expect((await handleAgentHook(hook(second.id, secondToken), second.id, deps)).status).toBe(202);
    const refused = await handleAgentHook(hook(second.id, secondToken), second.id, deps);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await refused.json()) as { error: { message: string } };
    expect(body.error.message).toBe("Busy right now, try again in a minute.");
    const other = await agentWithToken("shared-other");
    expect(
      (await handleAgentHook(hook(other.agent.id, other.token), other.agent.id, deps)).status,
    ).toBe(202);
    await background.settle();
  });

  it("creates a trigger token from the browser session, shown once, that the hook accepts", async () => {
    const deps = hookDeps();
    const browser = (path: string, cookie: string | null, body?: unknown) =>
      new Request(`${TEST_ORIGIN}${path}`, {
        method: "POST",
        headers: {
          origin: TEST_ORIGIN,
          host: new URL(TEST_ORIGIN).host,
          "content-type": "application/json",
          ...(cookie === null ? {} : { cookie }),
        },
        body: JSON.stringify(body ?? {}),
      });
    const created = await handleCreateAgent(
      browser("/api/agents", null, { spec: spec("browser-hook") }),
      deps,
    );
    const cookie = (created.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { id } = (await created.json()) as { id: string };
    const rotated = await handleRotateWebhookToken(
      browser(`/api/agents/${id}/webhook-token`, cookie),
      id,
      deps,
    );
    expect(rotated.status).toBe(201);
    const { token, hookUrl } = (await rotated.json()) as { token: string; hookUrl: string };
    expect(token).toMatch(/^dlgtr_[A-Za-z0-9_-]{43}$/);
    expect(hookUrl).toBe(`${TEST_ORIGIN}/api/hooks/agents/${id}`);
    expect((await handleAgentHook(hook(id, token), id, deps)).status).toBe(202);
    const again = await handleRotateWebhookToken(
      browser(`/api/agents/${id}/webhook-token`, cookie),
      id,
      deps,
    );
    const replaced = (await again.json()) as { token: string };
    expect(replaced.token).not.toBe(token);
    expect((await handleAgentHook(hook(id, token), id, deps)).status).toBe(401);
    await background.settle();
  });

  it("answers 404 while agent triggers are off", async () => {
    const { agent, token } = await agentWithToken("triggers-off");
    const response = await handleAgentHook(hook(agent.id, token), agent.id, {
      ...hookDeps(),
      env: { NODE_ENV: "test" },
      flags: { ...INTEROP, agentTriggers: false },
    });
    expect(response.status).toBe(404);
  });
});

describe("schedule trigger", () => {
  it("runs a due schedule once", async () => {
    const seen: MissionRunArgs[] = [];
    const { agent } = await agentWithToken("daily", {
      triggers: [{ kind: "manual" }, { kind: "schedule", time: "12:00", timezone: "UTC" }],
    });
    const deps = hookDeps(seen).api;
    const now = new Date(agent.createdAt.getTime() + 2 * 86_400_000);
    now.setUTCHours(18, 0, 0, 0);
    expect(await runDueScheduledAgents(app, now, deps)).toBe(1);
    expect(await runDueScheduledAgents(app, new Date(now.getTime() + 3_600_000), deps)).toBe(0);
    await background.settle();
    const scheduled = seen.filter(
      (args) => CustomAgentInputSchema.parse(args.input).agentId === agent.id,
    );
    expect(scheduled).toHaveLength(1);
    expect(CustomAgentInputSchema.parse(scheduled[0]?.input).message).toContain("12:00 UTC");
    const nextDay = new Date(now.getTime() + 86_400_000);
    expect(await runDueScheduledAgents(app, nextDay, deps)).toBe(1);
    await background.settle();
  });

  it("fires at the queued minute and queues the next day's tick", async () => {
    const seen: MissionRunArgs[] = [];
    const { agent } = await agentWithToken("queued-daily", {
      triggers: [{ kind: "schedule", time: "08:30", timezone: "Europe/Paris" }],
    });
    const queue = recordingQueue();
    const due = new Date(agent.createdAt.getTime() + 2 * 86_400_000);
    due.setUTCHours(7, 30, 0, 0);
    const api = hookDeps(seen).api;
    const early = await fireAgentTick(
      app,
      due,
      { api, now: () => new Date(due.getTime() - 60_000), queue },
      ON.env,
    );
    expect(early).toBe("early");
    const fired = await fireAgentTick(
      app,
      due,
      { api, now: () => new Date(due.getTime() + 5_000), queue },
      ON.env,
    );
    expect(fired).toBe("fired");
    await background.settle();
    expect(
      seen.filter((args) => CustomAgentInputSchema.parse(args.input).agentId === agent.id),
    ).toHaveLength(1);
    expect(queue.sent.map((entry) => entry.message)).toContainEqual({
      kind: "tick",
      target: "agent",
      id: agent.id,
      dueAt: new Date(due.getTime() + 86_400_000).toISOString(),
    });
    expect(
      await fireAgentTick(
        app,
        due,
        { api, now: () => new Date(due.getTime() + 5_000), queue },
        { NODE_ENV: "test" },
        { ...INTEROP, agentTriggers: false },
      ),
    ).toBe("off");
  });

  it("a scheduled run takes from the workspace's trigger budget", async () => {
    const { agent } = await agentWithToken("budgeted-daily", {
      triggers: [{ kind: "schedule", time: "09:00", timezone: "UTC" }],
    });
    const spent = createRateLimiter({ limit: 1, windowMs: 3_600_000 });
    expect(spent.take(agent.workspaceId).ok).toBe(true);
    const deps = hookDeps([], spent).api;
    const now = new Date(agent.createdAt.getTime() + 2 * 86_400_000);
    now.setUTCHours(18, 0, 0, 0);
    expect(await runDueScheduledAgents(app, now, deps)).toBe(0);
  });

  it("the daily sweep adds the scheduled runs it started to its report, only while triggers are on", async () => {
    const { agent } = await agentWithToken("swept", {
      triggers: [{ kind: "schedule", time: "06:00", timezone: "Europe/Paris" }],
    });
    const at = new Date(agent.createdAt.getTime() + 3 * 86_400_000);
    at.setUTCHours(20, 0, 0, 0);
    const deps = { ...hookDeps().api, now: () => at };
    const report = () => Response.json({ retention: {}, stalled: {} });
    const off = await withScheduledAgents(
      report(),
      deps,
      { NODE_ENV: "test" },
      { ...INTEROP, agentTriggers: false },
    );
    expect(Object.keys((await off.json()) as object).sort()).toEqual(["retention", "stalled"]);
    const on = await withScheduledAgents(report(), deps, ON.env);
    const body = (await on.json()) as { agents: { started: number } };
    expect(body.agents.started).toBeGreaterThanOrEqual(1);
    const refused = await withScheduledAgents(new Response(null, { status: 401 }), deps, ON.env);
    expect(refused.status).toBe(401);
    await background.settle();
  });
});
