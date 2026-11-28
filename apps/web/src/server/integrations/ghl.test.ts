import { AgentSpecSchema, type AgentSpec, CustomAgentInputSchema } from "@delegate/runtime";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { agentStore } from "../agents/store";
import type { InteropSwitch } from "../agents/api";
import { AGENT_HOOK_RUNS_PER_HOUR } from "../agents/hooks";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import type { MissionRunArgs, MissionRunner } from "../mission-runner";
import { getRunRecord, readEvents } from "../runs";
import { createRateLimiter } from "../session";
import {
  createBackground,
  createTestWebhooks,
  TEST_ORIGIN,
  testApiDeps,
  type TestWebhooks,
  workspaceWithToken,
} from "../v1/testing";
import { configureWebhooks } from "../webhooks/runtime";
import {
  checkGhlResumeUrl,
  GHL_RESUME_HOSTS,
  type GhlDeps,
  GhlActionRequestSchema,
  handleGhlAction,
  resumeGhlWorkflow,
} from "./ghl";

const ON: InteropSwitch = { env: { DELEGATE_INTEROP: "1", NODE_ENV: "test" } };
const OFF: InteropSwitch = { env: { NODE_ENV: "test" } };
const RESUME = "https://services.leadconnectorhq.com/workflows/actions/resume";
const REPLY = "Thanks, your order #1042 ships on Monday.";

let app: AppDatabase;
const background = createBackground();
let hooks: TestWebhooks;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
  hooks = createTestWebhooks(background);
  configureWebhooks(hooks.runtime);
});

beforeEach(() => {
  vi.stubEnv("DELEGATE_INTEROP", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await background.stop();
  configureWebhooks(null);
  await app.close();
});

function spec(slug: string, overrides: Partial<AgentSpec> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    name: `Agent ${slug}`,
    slug,
    instructions: "Answer the contact's question in one line.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [{ kind: "manual" }, { kind: "webhook" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    ...overrides,
  });
}

function replying(seen: MissionRunArgs[]): MissionRunner {
  return async (args) => {
    seen.push(args);
    await args.emit({
      type: "artifact.created",
      payload: {
        artifactId: `${args.runId}_agent_reply`,
        kind: "agent-reply",
        title: "Agent reply",
        version: 1,
        content: { text: REPLY, citations: [], toolCalls: [] },
      },
    });
    await args.emit({ type: "run.completed", payload: { summary: REPLY } });
    return { status: "completed" };
  };
}

function deps(seen: MissionRunArgs[] = [], interop: InteropSwitch = ON): GhlDeps {
  return {
    api: testApiDeps(app, background, {
      runner: () => ({ execution: "live", run: replying(seen) }),
    }),
    ...interop,
    hookLimiter: createRateLimiter({ limit: AGENT_HOOK_RUNS_PER_HOUR, windowMs: 3_600_000 }),
  };
}

function action(token: string | null, data: Record<string, unknown>, extras = {}): Request {
  return new Request(`${TEST_ORIGIN}/api/integrations/ghl/action`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({
      data,
      extras: { locationId: "loc_1", contactId: "con_9", workflowId: "wf_3", ...extras },
      meta: { key: "delegate_agent", version: "1.0" },
    }),
  });
}

async function agentWithToken(slug: string, overrides: Partial<AgentSpec> = {}) {
  const { session, token: apiToken } = await workspaceWithToken(app, slug);
  const store = agentStore(app, session);
  const agent = await store.create(spec(slug, overrides));
  const token = await store.rotateWebhookToken(agent.id);
  return { session, agent, token, apiToken };
}

async function eventsOf(userId: string, runId: string) {
  return readEvents(app, userId, runId, 0);
}

describe("GoHighLevel custom workflow action", () => {
  it("parses the documented action payload", () => {
    const parsed = GhlActionRequestSchema.parse({
      data: { agent: "support", message: "Where is my order?", tems: true },
      extras: { locationId: "xyz", contactId: "abc", workflowId: "def" },
      meta: { key: "custom_action_key", version: "1.0" },
    });
    expect(parsed.extras.locationId).toBe("xyz");
    expect(() =>
      GhlActionRequestSchema.parse({ data: { agent: "a" }, extras: {}, meta: {} }),
    ).toThrow();
  });

  it("starts a run for the named agent and answers pending", async () => {
    const seen: MissionRunArgs[] = [];
    const { agent, token, session } = await agentWithToken("ghl-start");
    const response = await handleGhlAction(
      action(token, { agent: agent.slug, message: "Where is my order?" }),
      deps(seen),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; runId: string; runUrl: string };
    expect(body.status).toBe("pending");
    expect(body.runUrl).toBe(`${TEST_ORIGIN}/runs/${body.runId}`);
    await background.settle();
    const input = CustomAgentInputSchema.parse(seen[0]?.input);
    expect(input.agentId).toBe(agent.id);
    expect(input.message).toBe("Where is my order?");
    expect(input.contextId).toBe("con_9");
    expect((await getRunRecord(app, session.userId, body.runId))?.mission).toBe("custom-agent");
  });

  it("rejects a request without valid GoHighLevel authentication", async () => {
    const first = await agentWithToken("ghl-auth-a");
    const second = await agentWithToken("ghl-auth-b");
    const message = { message: "hi" };
    const cases = [
      action(null, { agent: first.agent.slug, ...message }),
      action("not-a-token", { agent: first.agent.slug, ...message }),
      action(first.apiToken, { agent: first.agent.slug, ...message }),
      action(first.token, { agent: second.agent.slug, ...message }),
      action(first.token, { agent: second.agent.id, ...message }),
    ];
    for (const request of cases) expect((await handleGhlAction(request, deps())).status).toBe(401);
    expect(
      (await handleGhlAction(action(first.token, { agent: first.agent.id, ...message }), deps()))
        .status,
    ).toBe(200);
  });

  it("is not found while the gohighlevel switch is off, or for an agent without the webhook trigger", async () => {
    const { agent, token } = await agentWithToken("ghl-off");
    const request = action(token, { agent: agent.slug, message: "hi" });
    expect((await handleGhlAction(request, deps([], OFF))).status).toBe(404);
    const manual = await agentWithToken("ghl-manual", { triggers: [{ kind: "manual" }] });
    expect(
      (
        await handleGhlAction(
          action(manual.token, { agent: manual.agent.slug, message: "hi" }),
          deps(),
        )
      ).status,
    ).toBe(404);
  });

  it("refuses a resume URL outside HighLevel hosts", async () => {
    const refusals = [
      "https://attacker.example/resume",
      "https://services.leadconnectorhq.com.attacker.example/resume",
      "http://services.leadconnectorhq.com/resume",
      "https://169.254.169.254/latest/meta-data",
      "https://user:pass@services.leadconnectorhq.com/resume",
      "https://services.leadconnectorhq.com:8443/resume",
      "https://services.leadconnectorhq.com/resume?token=abc",
      "not a url",
    ];
    for (const url of refusals) expect(checkGhlResumeUrl(url).ok, url).toBe(false);
    for (const host of GHL_RESUME_HOSTS)
      expect(checkGhlResumeUrl(`https://${host}/x`).ok).toBe(true);

    const { agent, token, session } = await agentWithToken("ghl-refused");
    const sentBefore = hooks.sent.length;
    const response = await handleGhlAction(
      action(token, {
        agent: agent.slug,
        message: "hi",
        resumeUrl: "https://attacker.example/resume",
      }),
      deps(),
    );
    expect(response.status).toBe(200);
    const { runId } = (await response.json()) as { runId: string };
    await background.settle();
    const events = await eventsOf(session.userId, runId);
    expect(events.map((event) => event.type)).toContain("run.completed");
    const refused = events.find((event) => event.type === "integration.resume.refused");
    expect(refused?.payload).toMatchObject({ provider: "gohighlevel", host: "attacker.example" });
    expect(events.some((event) => event.type === "integration.resume.requested")).toBe(false);
    expect(hooks.sent.slice(sentBefore).some((sent) => sent.url.includes("attacker"))).toBe(false);
  });

  it("resume posts the reply text and run URL", async () => {
    const { agent, token, session } = await agentWithToken("ghl-resume");
    const response = await handleGhlAction(
      action(token, { agent: agent.slug, message: "Where is my order?", resumeUrl: RESUME }),
      deps(),
    );
    const { runId } = (await response.json()) as { runId: string };
    await background.settle();
    const sent = hooks.sent.find((entry) => entry.url === RESUME);
    if (sent === undefined) throw new Error("no resume call was sent");
    expect(sent.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(sent.body)).toEqual({
      locationId: "loc_1",
      contactId: "con_9",
      workflowId: "wf_3",
      status: "completed",
      reply: REPLY,
      runId,
      runUrl: `${TEST_ORIGIN}/runs/${runId}`,
    });
    const events = await eventsOf(session.userId, runId);
    expect(events.find((event) => event.type === "integration.resume.requested")?.payload).toEqual({
      provider: "gohighlevel",
      url: RESUME,
      origin: TEST_ORIGIN,
      extras: { locationId: "loc_1", contactId: "con_9", workflowId: "wf_3" },
    });
  });

  it("re-checks the resume host before sending", async () => {
    const before = hooks.sent.length;
    const outcome = await resumeGhlWorkflow(
      {
        runId: crypto.randomUUID(),
        status: "completed",
        reply: REPLY,
        url: "https://attacker.example/resume",
        origin: TEST_ORIGIN,
        extras: { locationId: "l", workflowId: "w" },
      },
      hooks.runtime,
    );
    expect(outcome.sent).toBe(false);
    expect(outcome.sent ? "" : outcome.reason).toContain("HighLevel");
    expect(hooks.sent.length).toBe(before);
  });
});
