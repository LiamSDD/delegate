import { randomBytes } from "node:crypto";

import {
  AgentReplySchema,
  AGENT_REPLY_KIND,
  AgentSpecSchema,
  type AgentSpec,
} from "@delegate/runtime";
import { createFetcher } from "@delegate/runtime/security";
import { AgentChatReplySchema, CreatedAgentSchema } from "@delegate/sdk/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { GET as widgetRoute } from "@/app/widget.js/route";

import { workspaceKnowledge } from "../assistants";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import {
  assignRoleModels,
  loadRunCredentials,
  saveCredential,
  type StoreDeps,
} from "../model-credentials";
import { readAllEvents } from "../runs";
import { createRuntimeRunner, loadRepoPrompts } from "../runtime-runner";
import { createSecretBox } from "../secrets";
import {
  createRateLimiter,
  type GuestSession,
  resolveGuest,
  SESSION_COOKIE,
  signSession,
} from "../session";
import type { V1Deps } from "../v1/handlers";
import {
  createBackground,
  dispatchV1,
  PUBLIC_TEST_ADDRESS,
  TEST_ORIGIN,
  TEST_SESSION_SECRET,
  testApiDeps,
  testV1Deps,
  v1Request,
} from "../v1/testing";
import { handleCreateAgent, handleRunAgent, handleUpdateAgent } from "./api";
import { registerAgentBundleSection, unregisterAgentBundleSection } from "./bundle";
import { handleListChecks, handleRunChecks } from "./checks";
import {
  type AgentStudioDeps,
  handleAddKnowledge,
  handleAgentActivity,
  handleCreateKey,
  handleDeleteMemory,
  handleEmbedMessage,
  handleExportAgent,
  handleImportAgent,
  handleListKnowledge,
  handleListMemory,
  embedAvailability,
} from "./studio-api";

const MODEL = "claude-sonnet-5-5";
const KEY = ["sk-ant-", "test", "-0123456789abcdef"].join("");
const ENV = { NODE_ENV: "test", DELEGATE_INTEROP: "1" };

let app: AppDatabase;
const background = createBackground();
const box = createSecretBox(randomBytes(32));
const sent: { body: Record<string, unknown>; text: string }[] = [];
let answer: (text: string) => string = () => "Hello.";

function anthropicStream(text: string): Response {
  const frames = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 20, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 12 },
    },
    { type: "message_stop" },
  ];
  return new Response(
    frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(""),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

const fakeFetch: typeof fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.anthropic.com/v1/models"))
    return Promise.resolve(Response.json({ data: [{ id: MODEL }] }));
  if (url.startsWith("https://api.anthropic.com/v1/messages")) {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const body = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
    sent.push({ body, text: raw });
    return Promise.resolve(anthropicStream(answer(raw)));
  }
  return Promise.resolve(new Response("unavailable", { status: 503 }));
};

function storeDeps(): StoreDeps {
  return {
    app,
    box,
    fetchImpl: fakeFetch,
    endpoint: {
      production: false,
      selfHostedOwner: false,
      resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]),
    },
  };
}

function runner() {
  return createRuntimeRunner({
    env: ENV,
    flags: { byok: true },
    fetchImpl: fakeFetch,
    loadPrompts: loadRepoPrompts,
    knowledge: (scope) => workspaceKnowledge(() => Promise.resolve(app), scope),
    byok: (scope, assigned) => loadRunCredentials(storeDeps(), scope, new Date(), assigned),
  });
}

function deps(): AgentStudioDeps {
  return {
    api: testApiDeps(app, background, { runner: () => ({ execution: "live", run: runner() }) }),
    env: ENV,
    knowledge: () => ({
      store: (session) => workspaceKnowledge(() => Promise.resolve(app), session),
      fetcher: () =>
        createFetcher({
          fetchImpl: () => Promise.reject(new Error("no network in this test")),
          resolveDns: () => Promise.resolve([PUBLIC_TEST_ADDRESS]),
        }),
    }),
    follow: { pollMs: 10, maxMs: 20_000 },
  };
}

function v1(): V1Deps {
  return {
    ...testV1Deps(app, background, {
      api: { runner: () => ({ execution: "live", run: runner() }) },
    }),
    interop: { env: ENV },
    agentChatPollMs: 10,
    agentChatWaitMs: 20_000,
  };
}

interface Visitor {
  session: GuestSession;
  cookie: string;
}

async function visitor(): Promise<Visitor> {
  const { session } = await resolveGuest(app, undefined, TEST_SESSION_SECRET);
  return { session, cookie: `${SESSION_COOKIE}=${signSession(session, TEST_SESSION_SECRET)}` };
}

function browser(
  method: string,
  path: string,
  who: Visitor | null,
  body?: unknown,
  origin = TEST_ORIGIN,
): Request {
  const form = body instanceof FormData;
  return new Request(`${TEST_ORIGIN}${path}`, {
    method,
    headers: {
      host: new URL(TEST_ORIGIN).host,
      origin,
      ...(who === null ? {} : { cookie: who.cookie }),
      ...(body === undefined || form ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  });
}

async function ownKey(who: Visitor): Promise<string> {
  const saved = await saveCredential(storeDeps(), {
    workspaceId: who.session.workspaceId,
    actorId: who.session.userId,
    providerId: "anthropic",
    label: "Mine",
    values: { apiKey: KEY },
  });
  expect(saved.check.status).toBe("valid");
  return saved.summary.id;
}

function agentSpec(slug: string, overrides: Record<string, unknown> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    name: `Agent ${slug}`,
    slug,
    instructions: "Answer customers of Northwind Bakery briefly.",
    roles: { main: "worker" },
    tools: [],
    knowledge: [],
    triggers: [{ kind: "manual" }],
    evals: [],
    approvals: { sideEffects: "ask" },
    version: 2,
    ...overrides,
  });
}

async function createAgent(who: Visitor, spec: AgentSpec) {
  const response = await handleCreateAgent(browser("POST", "/api/agents", who, { spec }), deps());
  expect(response.status).toBe(201);
  return CreatedAgentSchema.parse(await response.json());
}

async function chat(who: Visitor, agentId: string, message: string, contextId?: string) {
  const response = await handleRunAgent(
    browser("POST", `/api/agents/${agentId}/runs`, who, {
      message,
      ...(contextId === undefined ? {} : { contextId }),
    }),
    agentId,
    deps(),
  );
  expect(response.status).toBe(201);
  const { runId } = z.object({ runId: z.uuid() }).parse(await response.json());
  await background.settle();
  const events = await readAllEvents(app, who.session.userId, runId);
  const artifact = events.find(
    (event) => event.type === "artifact.created" && event.payload.kind === AGENT_REPLY_KIND,
  );
  const reply =
    artifact?.type === "artifact.created" ? AgentReplySchema.parse(artifact.payload.content) : null;
  return { runId, events, reply };
}

const lastSent = () => sent.at(-1);
const mainCalls = () =>
  sent.filter((call) => !call.text.includes("You keep the memory of an agent"));

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await background.stop();
  await app.close();
});

describe("the assigned model runs the agent everywhere", () => {
  it("sends the agent's own-key model for the test chat and for an embed message from another site", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("own-model", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        share: { public: true },
      }),
    );
    answer = () => "Fresh bread every morning.";
    sent.length = 0;

    const tested = await chat(owner, agent.id, "When do you bake?");
    expect(tested.reply?.text).toBe("Fresh bread every morning.");
    const activity = z
      .object({
        data: z.array(z.object({ runId: z.uuid(), channel: z.string(), events: z.number() })),
      })
      .parse(
        await (
          await handleAgentActivity(
            browser("GET", `/api/agents/${agent.id}/activity`, owner),
            agent.id,
            deps(),
          )
        ).json(),
      );
    expect(activity.data.map(({ runId, channel, events }) => ({ runId, channel, events }))).toEqual(
      [{ runId: tested.runId, channel: "chat", events: tested.events.length }],
    );
    expect(sent.length).toBeGreaterThan(0);
    for (const call of sent) expect(call.body.model).toBe(MODEL);

    sent.length = 0;
    const embed = await handleEmbedMessage(
      browser("POST", `/api/embed/agents/${agent.id}/messages`, null, {
        message: "When do you bake?",
        visitor: "visitor-from-shop",
      }),
      agent.id,
      deps(),
    );
    expect(embed.status).toBe(200);
    const stream = await embed.text();
    await background.settle();
    expect(stream).toContain("event: reply");
    expect(stream).toContain("Fresh bread every morning.");
    expect(stream).not.toContain(KEY);
    expect(stream).not.toContain(credentialId);
    expect(sent.length).toBeGreaterThan(0);
    for (const call of sent) expect(call.body.model).toBe(MODEL);
  });

  it("keeps a free-model agent off the workspace's default key, which a version 1 agent still uses", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const everyRole = [{ credentialId, model: MODEL }];
    await assignRoleModels(storeDeps(), owner.session, {
      planner: everyRole,
      worker: everyRole,
      fast: everyRole,
    });
    const legacy = await createAgent(owner, agentSpec("workspace-default", { version: 1 }));
    sent.length = 0;
    await chat(owner, legacy.id, "Hello");
    expect(sent.length).toBeGreaterThan(0);
    const agent = await createAgent(owner, agentSpec("free-model", { model: { kind: "free" } }));
    sent.length = 0;
    await chat(owner, agent.id, "Hello");
    expect(sent).toEqual([]);
  });
});

describe("embed endpoints", () => {
  it("serve the widget to any origin, refuse a foreign origin and unshared agents", async () => {
    const widget = widgetRoute();
    expect(widget.headers.get("access-control-allow-origin")).toBe("*");
    expect(widget.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    const source = await widget.text();
    expect(source).toContain('getAttribute("data-agent")');
    expect(source).toContain("data-theme");
    expect(source).toContain("data-accent");
    expect(source).toContain("data-position");

    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const shared = await createAgent(
      owner,
      agentSpec("shared-embed", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        share: { public: true },
      }),
    );
    const foreign = await handleEmbedMessage(
      browser(
        "POST",
        `/api/embed/agents/${shared.id}/messages`,
        null,
        { message: "Hi" },
        "https://shop.example",
      ),
      shared.id,
      deps(),
    );
    expect(foreign.status).toBe(403);

    const hidden = await createAgent(owner, agentSpec("private-agent"));
    const refused = await handleEmbedMessage(
      browser("POST", `/api/embed/agents/${hidden.id}/messages`, null, { message: "Hi" }),
      hidden.id,
      deps(),
    );
    expect(refused.status).toBe(404);
  });
});

describe("knowledge files", () => {
  it("indexes an uploaded file and cites it when a question needs it", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("with-files", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
      }),
    );
    const form = new FormData();
    form.append(
      "file",
      new File(
        [
          "# Northwind price list\n\nThe sourdough loaf costs 4.20 EUR. The rye loaf costs 3.80 EUR.\nDelivery is free above 20 EUR.\n",
        ],
        "prices.md",
        { type: "text/markdown" },
      ),
    );
    const uploaded = await handleAddKnowledge(
      browser("POST", `/api/agents/${agent.id}/knowledge`, owner, form),
      agent.id,
      deps(),
    );
    expect(uploaded.status).toBe(201);
    const source = z
      .object({ status: z.string(), chunks: z.number(), title: z.string() })
      .parse(await uploaded.json());
    expect(source).toMatchObject({ status: "indexed", title: "prices.md" });
    expect(source.chunks).toBeGreaterThan(0);

    const broken = new FormData();
    broken.append("file", new File([new Uint8Array([0xff, 0xfe, 0x00, 0x01])], "photo.bin"));
    const failed = await handleAddKnowledge(
      browser("POST", `/api/agents/${agent.id}/knowledge`, owner, broken),
      agent.id,
      deps(),
    );
    expect(
      z.object({ status: z.string(), error: z.string() }).parse(await failed.json()),
    ).toMatchObject({
      status: "failed",
    });
    const listed = z
      .object({ data: z.array(z.object({ status: z.string() })) })
      .parse(
        await (
          await handleListKnowledge(
            browser("GET", `/api/agents/${agent.id}/knowledge`, owner),
            agent.id,
            deps(),
          )
        ).json(),
      );
    expect(listed.data.map((row) => row.status)).toEqual(["indexed", "failed"]);

    answer = () => "The sourdough loaf costs 4.20 EUR [1].";
    sent.length = 0;
    const result = await chat(owner, agent.id, "How much is the sourdough loaf?");
    expect(lastSent()?.text).toContain("The sourdough loaf costs 4.20 EUR");
    expect(result.reply?.citations.map((citation) => citation.title)).toEqual(["prices.md"]);
    expect(result.reply?.citations[0]?.url).toMatch(/^delegate:\/\/knowledge\//);
  });
});

describe("memory", () => {
  it("remembers a fact from turn 1 in a later conversation and forgets it when cleared", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("remembers", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        memory: { enabled: true, perVisitor: true, global: false, retentionDays: 30 },
      }),
    );
    answer = (text) =>
      text.includes("You keep the memory of an agent")
        ? JSON.stringify({ facts: [{ text: "Dana is allergic to sesame.", scope: "visitor" }] })
        : "Noted, Dana.";
    await chat(owner, agent.id, "I'm Dana and I'm allergic to sesame.");
    const listed = z
      .object({ data: z.array(z.object({ fact: z.string(), scope: z.string() })) })
      .parse(
        await (
          await handleListMemory(
            browser("GET", `/api/agents/${agent.id}/memory`, owner),
            agent.id,
            deps(),
          )
        ).json(),
      );
    expect(listed.data.map(({ fact, scope }) => ({ fact, scope }))).toEqual([
      { fact: "Dana is allergic to sesame.", scope: "visitor" },
    ]);

    answer = (text) =>
      text.includes("You keep the memory of an agent") ? '{"facts": []}' : "Take the plain rye.";
    sent.length = 0;
    await chat(owner, agent.id, "Which loaf can I eat?");
    expect(mainCalls().at(0)?.text).toContain("Dana is allergic to sesame.");

    const cleared = await handleDeleteMemory(
      browser("DELETE", `/api/agents/${agent.id}/memory`, owner),
      agent.id,
      null,
      deps(),
    );
    expect(z.object({ deleted: z.number() }).parse(await cleared.json()).deleted).toBe(1);
    sent.length = 0;
    await chat(owner, agent.id, "Which loaf can I eat?");
    expect(mainCalls().at(0)?.text).not.toContain("sesame");
  });
});

describe("agent checks", () => {
  const BatchBody = z.object({
    batch: z
      .object({
        current: z.boolean(),
        total: z.number(),
        passed: z.number(),
        failed: z.number(),
        running: z.number(),
        results: z.array(
          z.object({
            outcome: z.string(),
            missing: z.array(z.string()),
            forbidden: z.array(z.string()),
            reply: z.string().nullable(),
            runId: z.string().nullable(),
          }),
        ),
      })
      .nullable(),
  });

  it("runs the checks on save and on demand, and grades each reply with its evidence", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    answer = (raw) =>
      raw.includes("open on Sunday") ? "Yes, we are open on Sunday from 9:00." : "Try the rye.";
    sent.length = 0;
    const agent = await createAgent(
      owner,
      agentSpec("checked", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        memory: { enabled: true, perVisitor: true, global: true, retentionDays: 30 },
        evals: [
          { input: "Are you open on Sunday?", mustInclude: ["sunday"], mustNotInclude: ["closed"] },
          { input: "What bread do you sell?", mustInclude: ["sourdough"], mustNotInclude: [] },
        ],
      }),
    );
    await background.settle();
    const listed = BatchBody.parse(
      await (
        await handleListChecks(
          browser("GET", `/api/agents/${agent.id}/checks`, owner),
          agent.id,
          deps(),
        )
      ).json(),
    );
    expect(listed.batch).toMatchObject({
      current: true,
      total: 2,
      passed: 1,
      failed: 1,
      running: 0,
    });
    expect(listed.batch?.results.map((result) => result.outcome)).toEqual(["passed", "failed"]);
    expect(listed.batch?.results[1]?.missing).toEqual(["sourdough"]);
    expect(listed.batch?.results[1]?.reply).toBe("Try the rye.");
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.some((call) => call.text.includes("You keep the memory"))).toBe(false);

    answer = () => "Sourdough every Sunday.";
    const started = await handleRunChecks(
      browser("POST", `/api/agents/${agent.id}/checks`, owner, {}),
      agent.id,
      deps(),
    );
    expect(started.status).toBe(202);
    await background.settle();
    const again = BatchBody.parse(
      await (
        await handleListChecks(
          browser("GET", `/api/agents/${agent.id}/checks`, owner),
          agent.id,
          deps(),
        )
      ).json(),
    );
    expect(again.batch?.passed).toBe(2);
    expect(again.batch?.results[0]?.runId).not.toBe(listed.batch?.results[0]?.runId);
  });

  it("says when an agent has no checks to run", async () => {
    const owner = await visitor();
    const agent = await createAgent(owner, agentSpec("unchecked"));
    const response = await handleRunChecks(
      browser("POST", `/api/agents/${agent.id}/checks`, owner, {}),
      agent.id,
      deps(),
    );
    expect(response.status).toBe(400);
    const listed = BatchBody.parse(
      await (
        await handleListChecks(
          browser("GET", `/api/agents/${agent.id}/checks`, owner),
          agent.id,
          deps(),
        )
      ).json(),
    );
    expect(listed.batch).toBeNull();
  });
});

describe("separate budgets", () => {
  it("embed traffic draws on the agent's own budget, not the owner's automations", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("busy-site", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        share: { public: true },
      }),
    );
    answer = () => "Open daily.";
    const triggers = createRateLimiter({ limit: 1, windowMs: 3_600_000 });
    const embed = createRateLimiter({ limit: 1, windowMs: 3_600_000 });
    const budgeted: AgentStudioDeps = {
      ...deps(),
      api: testApiDeps(app, background, {
        runner: () => ({ execution: "live", run: runner() }),
        agentLimits: {
          changes: createRateLimiter({ limit: 100, windowMs: 3_600_000 }),
          triggers,
          embed,
        },
      }),
    };
    const message = (visitorKey: string) =>
      handleEmbedMessage(
        browser("POST", `/api/embed/agents/${agent.id}/messages`, null, {
          message: "When are you open?",
          visitor: visitorKey,
        }),
        agent.id,
        budgeted,
      );
    const first = await message("visitor-budget-1");
    expect(first.status).toBe(200);
    await first.text();
    await background.settle();
    const second = await message("visitor-budget-2");
    expect(second.status).toBe(429);
    expect(triggers.take(owner.session.workspaceId).ok).toBe(true);
  });
});

describe("public lookup for the embed", () => {
  it("tells a private agent apart from a missing one", async () => {
    const owner = await visitor();
    const hidden = await createAgent(owner, agentSpec("hidden-desk"));
    const shared = await createAgent(owner, agentSpec("shared-desk", { share: { public: true } }));
    const stranger = await visitor();
    expect(await embedAvailability(app, hidden.id, owner.session)).toEqual({
      kind: "private",
      agentId: hidden.id,
    });
    expect(await embedAvailability(app, hidden.id, stranger.session)).toEqual({
      kind: "unavailable",
    });
    expect(await embedAvailability(app, hidden.id, null)).toEqual({ kind: "unavailable" });
    expect(await embedAvailability(app, shared.id, null)).toMatchObject({
      kind: "public",
      view: { id: shared.id, name: "Agent shared-desk" },
    });
    expect(
      await embedAvailability(app, "6a4d1f7e-3b2c-4d5e-8f9a-0b1c2d3e4f5a", owner.session),
    ).toEqual({ kind: "unavailable" });
  });
});

describe("conversation history", () => {
  it("sends earlier turns of the same conversation, and only those", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("threads", {
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        share: { public: true },
      }),
    );
    answer = () => "We have rye, spelt and a seeded sourdough.";
    await chat(owner, agent.id, "Which breads do you bake?", "thread-a");
    answer = () => "The spelt loaf is baked on Tuesdays.";
    sent.length = 0;
    await chat(owner, agent.id, "When is the second one baked?", "thread-a");
    const followUp = z
      .object({ messages: z.array(z.object({ role: z.string() })) })
      .parse(mainCalls().at(0)?.body);
    expect(followUp.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"]);
    expect(mainCalls().at(0)?.text).toContain("Which breads do you bake?");
    expect(mainCalls().at(0)?.text).toContain("We have rye, spelt and a seeded sourdough.");

    sent.length = 0;
    await chat(owner, agent.id, "When is the second one baked?", "thread-b");
    expect(mainCalls().at(0)?.text).not.toContain("Which breads do you bake?");

    answer = () => "Rye and spelt.";
    const first = await handleEmbedMessage(
      browser("POST", `/api/embed/agents/${agent.id}/messages`, null, {
        message: "Which breads are vegan?",
        visitor: "visitor-one-1234",
        contextId: "embed-thread",
      }),
      agent.id,
      deps(),
    );
    await first.text();
    await background.settle();
    sent.length = 0;
    const someoneElse = await handleEmbedMessage(
      browser("POST", `/api/embed/agents/${agent.id}/messages`, null, {
        message: "And the cheapest?",
        visitor: "visitor-two-5678",
        contextId: "embed-thread",
      }),
      agent.id,
      deps(),
    );
    await someoneElse.text();
    await background.settle();
    expect(mainCalls().at(0)?.text).not.toContain("Which breads are vegan?");
    sent.length = 0;
    const same = await handleEmbedMessage(
      browser("POST", `/api/embed/agents/${agent.id}/messages`, null, {
        message: "And the cheapest?",
        visitor: "visitor-one-1234",
        contextId: "embed-thread",
      }),
      agent.id,
      deps(),
    );
    await same.text();
    await background.settle();
    expect(mainCalls().at(0)?.text).toContain("Which breads are vegan?");
  });
});

describe("export and import", () => {
  it("moves an agent with its knowledge into another workspace where it runs on that workspace's key", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const agent = await createAgent(
      owner,
      agentSpec("portable", {
        identityPrompt: "You are Ada of Northwind Bakery.",
        model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
        memory: { enabled: false, perVisitor: true, global: false, retentionDays: 30 },
        share: { public: true },
      }),
    );
    await handleAddKnowledge(
      browser("POST", `/api/agents/${agent.id}/knowledge`, owner, {
        kind: "text",
        title: "Opening hours",
        body: "Northwind opens at 7:00 and closes at 18:30 every weekday.",
      }),
      agent.id,
      deps(),
    );
    const seen: string[] = [];
    registerAgentBundleSection("tasks", {
      exportFor: () => Promise.resolve([{ title: "Daily stock check" }]),
      importInto: (context, data) => {
        seen.push(`${context.agentId}:${JSON.stringify(data)}`);
        return Promise.resolve();
      },
    });
    try {
      const exported = await handleExportAgent(
        browser("GET", `/api/agents/${agent.id}/export`, owner),
        agent.id,
        deps(),
      );
      expect(exported.headers.get("content-disposition")).toContain("portable.agent.json");
      const text = await exported.text();
      expect(text).not.toContain(credentialId);
      expect(text).not.toContain(KEY);
      const bundle = z.record(z.string(), z.unknown()).parse(JSON.parse(text));

      const other = await visitor();
      const otherKey = await ownKey(other);
      const imported = await handleImportAgent(
        browser("POST", "/api/agents/import", other, bundle),
        deps(),
      );
      expect(imported.status).toBe(201);
      const created = z
        .object({ id: z.uuid(), slug: z.string(), notes: z.array(z.string()) })
        .parse(await imported.json());
      expect(created.slug).toBe("portable");
      expect(created.notes.join(" ")).toContain("Public sharing is off");
      expect(seen).toEqual([`${created.id}:[{"title":"Daily stock check"}]`]);

      answer = () => "We open at 7:00 [1].";
      sent.length = 0;
      const result = await chat(other, created.id, "When do you open?");
      expect(result.reply?.text).toBe("We open at 7:00 [1].");
      expect(result.reply?.citations.map((citation) => citation.title)).toEqual(["Opening hours"]);
      expect(lastSent()?.body.model).toBe(MODEL);
      expect(lastSent()?.text).toContain("You are Ada of Northwind Bakery.");
      const events = await readAllEvents(app, other.session.userId, result.runId);
      const created_ = events.find((event) => event.type === "run.created");
      expect(JSON.stringify(created_)).toContain(otherKey);
    } finally {
      unregisterAgentBundleSection("tasks");
    }
  });

  it("refuses a file that is not an agent export", async () => {
    const owner = await visitor();
    const response = await handleImportAgent(
      browser("POST", "/api/agents/import", owner, { format: "something-else" }),
      deps(),
    );
    expect(response.status).toBe(400);
  });
});

describe("agent API keys", () => {
  it("answer the v1 chat endpoint for their own agent only", async () => {
    const owner = await visitor();
    const credentialId = await ownKey(owner);
    const spec = agentSpec("api-agent", {
      model: { kind: "own", credentialId, providerId: "anthropic", model: MODEL },
    });
    const agent = await createAgent(owner, spec);
    const other = await createAgent(owner, agentSpec("other-agent"));
    const created = await handleCreateKey(
      browser("POST", `/api/agents/${agent.id}/keys`, owner, { name: "Help desk" }),
      agent.id,
      deps(),
    );
    expect(created.status).toBe(201);
    const { key } = z.object({ key: z.string().startsWith("dlgak_") }).parse(await created.json());

    answer = () => "Hello from the API.";
    const replied = await dispatchV1(
      v1Request("POST", `/agents/${agent.id}/chat`, {
        token: key,
        body: { message: "Hi", visitorId: "crm-contact-42" },
      }),
      v1(),
    );
    expect(replied.status).toBe(200);
    const body = AgentChatReplySchema.parse(await replied.json());
    expect(body).toMatchObject({ status: "completed", reply: { text: "Hello from the API." } });

    const wrong = await dispatchV1(
      v1Request("POST", `/agents/${other.id}/chat`, { token: key, body: { message: "Hi" } }),
      v1(),
    );
    expect(wrong.status).toBe(404);
    const elsewhere = await dispatchV1(v1Request("GET", "/runs", { token: key }), v1());
    expect(elsewhere.status).toBe(401);

    const updated = await handleUpdateAgent(
      browser("PATCH", `/api/agents/${agent.id}`, owner, { spec, version: agent.version }),
      agent.id,
      deps(),
    );
    expect(updated.status).toBe(200);
  });
});
