import { createHmac } from "node:crypto";

import { AgentCardSchema, TaskSchema } from "@delegate/interop/a2a";
import { STANDARD_WEBHOOK_HEADERS, WEBHOOK_HEADERS } from "@delegate/sdk/contract";
import { parseSse } from "@delegate/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { WELL_KNOWN_REWRITES } from "../../../next.config";

import { INTEROP } from "@/flags";

import { AgentSpecSchema } from "@delegate/runtime";

import type { InteropSwitch } from "../agents/api";
import { agentStore } from "../agents/store";
import { createApiToken } from "../api-tokens";
import { getRunRecord } from "../runs";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { updateAutomation } from "../workspace-settings";
import { createRateLimiter, type GuestSession, resolveGuest } from "../session";
import {
  createBackground,
  createTestWebhooks,
  testApiDeps,
  type TestWebhooks,
} from "../v1/testing";
import { configureWebhooks } from "../webhooks/runtime";
import { type A2aDeps, handleA2aRequest, handleAgentCard, handlePlatformCard } from "./backend";

const ORIGIN = "https://delegate.example";
const SECRET = "s".repeat(32);

const ON: InteropSwitch = { env: {}, flags: { ...INTEROP, a2a: true, agentBuilder: true } };
const OFF: InteropSwitch = { env: {}, flags: { ...INTEROP, a2a: false } };

let app: AppDatabase;
const background = createBackground();
let hooks: TestWebhooks;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

beforeEach(() => {
  hooks = createTestWebhooks(background);
  hooks.taskPushes = true;
  configureWebhooks(hooks.runtime);
});

afterAll(async () => {
  await background.stop();
  configureWebhooks(null);
  await app.close();
});

function deps(interop: InteropSwitch = ON): A2aDeps {
  return {
    api: testApiDeps(app, background),
    interop,
    limiter: createRateLimiter({ limit: 1_000, windowMs: 60_000 }),
    pollMs: 10,
    blockingWaitMs: 5_000,
    streamMaxMs: 10_000,
  };
}

async function workspace(): Promise<{ session: GuestSession; token: string }> {
  const { session } = await resolveGuest(app, undefined, SECRET);
  const { token } = await createApiToken(app, session, "a2a client");
  return { session, token };
}

let rpcId = 0;

function rpc(
  path: string,
  method: string,
  params: unknown,
  token: string | null,
  headers: Record<string, string> = {},
) {
  rpcId += 1;
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
  });
}

function userMessage(text: string, extra: Record<string, unknown> = {}) {
  return {
    message: {
      messageId: `m-${String(rpcId)}`,
      role: "ROLE_USER",
      parts: [{ text }],
      ...extra,
    },
  };
}

const XRAY = { kind: "mission", missionId: "company-xray" } as const;

const ResultSchema = z.object({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.unknown() });
const ErrorSchema = z.object({
  jsonrpc: z.literal("2.0"),
  error: z.object({ code: z.number(), message: z.string() }),
});

async function resultOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(200);
  return ResultSchema.parse(await response.json()).result;
}

async function errorOf(response: Response) {
  return ErrorSchema.parse(await response.json()).error;
}

async function sendXray(token: string, extra: Record<string, unknown> = {}) {
  const result = await resultOf(
    await handleA2aRequest(
      rpc(
        "/a2a/missions/company-xray",
        "SendMessage",
        { ...userMessage("Map https://acme.example please"), ...extra },
        token,
        { "a2a-version": "1.0" },
      ),
      XRAY,
      deps(),
    ),
  );
  return TaskSchema.parse(z.object({ task: z.unknown() }).parse(result).task);
}

async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("A2A cards", () => {
  it("serves the cards under the A2A well-known paths through rewrites", () => {
    expect(WELL_KNOWN_REWRITES).toEqual(
      expect.arrayContaining([
        { source: "/.well-known/agent-card.json", destination: "/api/a2a/card" },
        {
          source: "/a2a/:agentId/.well-known/agent-card.json",
          destination: "/api/a2a/agents/:agentId/card",
        },
      ]),
    );
  });

  it("serves the platform card publicly and only while a2a is on", async () => {
    const response = handlePlatformCard(
      new Request(`${ORIGIN}/.well-known/agent-card.json`),
      deps(),
    );
    expect(response.status).toBe(200);
    const card = AgentCardSchema.parse(await response.json());
    expect(card.skills.map((skill) => skill.id)).toEqual(
      expect.arrayContaining(["company-xray", "custom-goal", "autopilot"]),
    );
    expect(
      handlePlatformCard(new Request(`${ORIGIN}/.well-known/agent-card.json`), deps(OFF)).status,
    ).toBe(404);
  });

  it("serves an agent's card only to a token of its workspace", async () => {
    const owner = await workspace();
    const response = await handleAgentCard(
      new Request(`${ORIGIN}/a2a/nobody/.well-known/agent-card.json`),
      "nobody",
      deps(),
    );
    expect(response.status).toBe(401);
    const missing = await handleAgentCard(
      new Request(`${ORIGIN}/a2a/nobody/.well-known/agent-card.json`, {
        headers: { authorization: `Bearer ${owner.token}` },
      }),
      "nobody",
      deps(),
    );
    expect(missing.status).toBe(404);
  });
});

describe("A2A agent trigger", () => {
  it("reaches an agent over A2A only when its A2A trigger is on", async () => {
    const owner = await workspace();
    const store = agentStore(app, owner.session);
    const base = {
      instructions: "Answer briefly.",
      roles: { main: "worker" },
      tools: [],
      knowledge: [],
      evals: [],
      approvals: { sideEffects: "ask" },
    };
    const closed = await store.create(
      AgentSpecSchema.parse({
        ...base,
        name: "Closed",
        slug: "closed",
        triggers: [{ kind: "manual" }],
      }),
    );
    const open = await store.create(
      AgentSpecSchema.parse({
        ...base,
        name: "Open",
        slug: "open",
        triggers: [{ kind: "manual" }, { kind: "a2a" }],
      }),
    );
    const card = (ref: string) =>
      handleAgentCard(
        new Request(`${ORIGIN}/a2a/${ref}/.well-known/agent-card.json`, {
          headers: { authorization: `Bearer ${owner.token}` },
        }),
        ref,
        deps(),
      );
    expect((await card(closed.id)).status).toBe(404);
    expect((await card(open.id)).status).toBe(200);
    const send = (agentId: string) =>
      handleA2aRequest(
        rpc(`/a2a/${agentId}`, "SendMessage", userMessage("Hello"), owner.token, {
          "a2a-version": "1.0",
        }),
        { kind: "agent", ref: agentId },
        deps(),
      );
    const refused = await send(closed.id);
    expect(refused.status).toBe(404);
    const task = TaskSchema.parse(
      z.object({ task: z.unknown() }).parse(await resultOf(await send(open.id))).task,
    );
    const record = await getRunRecord(app, owner.session.userId, task.id);
    expect(record?.input.contextId).toBe(task.contextId);
    expect(task.contextId).not.toBe(task.id);
  });
});

describe("A2A JSON-RPC", () => {
  it("refuses a request without a token and is not served while a2a is off", async () => {
    const anonymous = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "SendMessage", userMessage("hi"), null),
      XRAY,
      deps(),
    );
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toMatch(/^Bearer/);
    const { token } = await workspace();
    const off = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "SendMessage", userMessage("hi"), token),
      XRAY,
      deps(OFF),
    );
    expect(off.status).toBe(404);
  });

  it("accepts 0.3 method aliases", async () => {
    const { token } = await workspace();
    const modern = await sendXray(token);
    expect(modern.status.state).toMatch(/TASK_STATE_(WORKING|INPUT_REQUIRED|COMPLETED)/);
    const legacy = z
      .object({
        kind: z.literal("task"),
        id: z.uuid(),
        contextId: z.string(),
        status: z.object({ state: z.string() }),
      })
      .parse(
        await resultOf(
          await handleA2aRequest(
            rpc(
              "/a2a/missions/company-xray",
              "message/send",
              {
                message: {
                  kind: "message",
                  messageId: "legacy-1",
                  role: "user",
                  parts: [{ kind: "text", text: "Map https://acme.example" }],
                },
              },
              token,
            ),
            XRAY,
            deps(),
          ),
        ),
      );
    expect(legacy.id).not.toBe(modern.id);
    expect(legacy.status.state).toMatch(/working|input-required|completed/);
    const fetched = await resultOf(
      await handleA2aRequest(
        rpc("/a2a/missions/company-xray", "tasks/get", { id: legacy.id }, token),
        XRAY,
        deps(),
      ),
    );
    expect(fetched).toMatchObject({ kind: "task", id: legacy.id });
  });

  it("refuses a message the mission cannot use, and an unsupported version", async () => {
    const { token } = await workspace();
    const noUrl = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "SendMessage", userMessage("no address here"), token),
      XRAY,
      deps(),
    );
    expect((await errorOf(noUrl)).code).toBe(-32602);
    const version = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "SendMessage", userMessage("https://acme.example"), token, {
        "a2a-version": "2.0",
      }),
      XRAY,
      deps(),
    );
    expect((await errorOf(version)).code).toBe(-32009);
    const unknown = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "tasks/explode", {}, token),
      XRAY,
      deps(),
    );
    expect((await errorOf(unknown)).code).toBe(-32601);
  });

  it("SendStreamingMessage streams statusUpdate events and ends with the final artifact", async () => {
    const { session, token } = await workspace();
    await updateAutomation(app, session, { autoApprovePlans: true });
    const response = await handleA2aRequest(
      rpc(
        "/a2a/missions/company-xray",
        "SendStreamingMessage",
        userMessage("Map https://acme.example"),
        token,
        { "a2a-version": "1.0" },
      ),
      XRAY,
      deps(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const events: unknown[] = [];
    for await (const event of parseSse(response.body ?? new ReadableStream()))
      events.push(ResultSchema.parse(JSON.parse(event.data)).result);
    const kinds = events.map(
      (event) => Object.keys(z.record(z.string(), z.unknown()).parse(event))[0],
    );
    expect(kinds[0]).toBe("task");
    expect(kinds.at(-1)).toBe("statusUpdate");
    expect(kinds.at(-2)).toBe("artifactUpdate");
    const last = z
      .object({ statusUpdate: z.object({ status: z.object({ state: z.string() }) }) })
      .parse(events.at(-1));
    expect(last.statusUpdate.status.state).toBe("TASK_STATE_COMPLETED");
    const artifact = z
      .object({
        artifactUpdate: z.object({
          lastChunk: z.literal(true),
          artifact: z.object({ artifactId: z.string(), parts: z.array(z.unknown()).min(1) }),
        }),
      })
      .parse(events.at(-2));
    expect(artifact.artifactUpdate.artifact.artifactId.length).toBeGreaterThan(0);
  });

  it("speaks 0.3 event shapes on message/stream", async () => {
    const { session, token } = await workspace();
    await updateAutomation(app, session, { autoApprovePlans: true });
    const response = await handleA2aRequest(
      rpc(
        "/a2a/missions/company-xray",
        "message/stream",
        {
          message: {
            kind: "message",
            messageId: "legacy-stream",
            role: "user",
            parts: [{ kind: "text", text: "Map https://acme.example" }],
          },
        },
        token,
      ),
      XRAY,
      deps(),
    );
    const events: unknown[] = [];
    for await (const event of parseSse(response.body ?? new ReadableStream()))
      events.push(ResultSchema.parse(JSON.parse(event.data)).result);
    expect(events[0]).toMatchObject({ kind: "task" });
    expect(events.at(-1)).toMatchObject({
      kind: "status-update",
      final: true,
      status: { state: "completed" },
    });
  });

  it("GetTask from another workspace returns TaskNotFound", async () => {
    const owner = await workspace();
    const stranger = await workspace();
    const task = await sendXray(owner.token);
    const foreign = await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "GetTask", { id: task.id }, stranger.token),
      XRAY,
      deps(),
    );
    expect(await errorOf(foreign)).toMatchObject({ code: -32001 });
    const otherMission = await handleA2aRequest(
      rpc("/a2a/missions/custom-goal", "GetTask", { id: task.id }, owner.token),
      { kind: "mission", missionId: "custom-goal" },
      deps(),
    );
    expect(await errorOf(otherMission)).toMatchObject({ code: -32001 });
    const own = TaskSchema.parse(
      await resultOf(
        await handleA2aRequest(
          rpc("/a2a/missions/company-xray", "GetTask", { id: task.id }, owner.token),
          XRAY,
          deps(),
        ),
      ),
    );
    expect(own.id).toBe(task.id);
  });

  it("cancels a task, and refuses to cancel it twice", async () => {
    const { token } = await workspace();
    const task = await sendXray(token);
    const cancel = () =>
      handleA2aRequest(
        rpc("/a2a/missions/company-xray", "CancelTask", { id: task.id }, token),
        XRAY,
        deps(),
      );
    const first = await cancel();
    const body: unknown = await first.json();
    const cancelled = z.object({ result: TaskSchema }).safeParse(body);
    if (cancelled.success) {
      expect(cancelled.data.result.status.state).toBe("TASK_STATE_CANCELED");
      expect((await errorOf(await cancel())).code).toBe(-32002);
    } else expect(ErrorSchema.parse(body).error.code).toBe(-32002);
  });
});

describe("A2A push notifications", () => {
  it("push config with a private URL is refused", async () => {
    const { token } = await workspace();
    const task = await sendXray(token);
    hooks.dns.set("internal.example", ["10.1.2.3"]);
    for (const url of [
      "https://internal.example/a2a",
      "http://hooks.example.com/a2a",
      "https://127.0.0.1/a2a",
    ]) {
      const response = await handleA2aRequest(
        rpc(
          "/a2a/missions/company-xray",
          "CreateTaskPushNotificationConfig",
          { taskId: task.id, url },
          token,
        ),
        XRAY,
        deps(),
      );
      expect((await errorOf(response)).code, url).toBe(-32602);
    }
    const listed = await resultOf(
      await handleA2aRequest(
        rpc(
          "/a2a/missions/company-xray",
          "ListTaskPushNotificationConfigs",
          { taskId: task.id },
          token,
        ),
        XRAY,
        deps(),
      ),
    );
    expect(listed).toEqual({ configs: [], nextPageToken: "" });
  });

  it("push delivery is signed like webhooks", async () => {
    const { token } = await workspace();
    const pushToken = "client-chosen-verification-token";
    const task = await sendXray(token, {
      configuration: {
        returnImmediately: true,
        taskPushNotificationConfig: { url: "https://client.example/a2a/push", token: pushToken },
      },
    });
    const listed = z
      .object({ configs: z.array(z.object({ id: z.uuid(), taskId: z.string(), url: z.string() })) })
      .parse(
        await resultOf(
          await handleA2aRequest(
            rpc(
              "/a2a/missions/company-xray",
              "tasks/pushNotificationConfig/list",
              { taskId: task.id },
              token,
              { "a2a-version": "1.0" },
            ),
            XRAY,
            deps(),
          ),
        ),
      );
    expect(listed.configs).toEqual([
      expect.objectContaining({ taskId: task.id, url: "https://client.example/a2a/push" }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(pushToken);
    await handleA2aRequest(
      rpc("/a2a/missions/company-xray", "CancelTask", { id: task.id }, token),
      XRAY,
      deps(),
    );
    await until(
      () => hooks.sent.some((sent) => sent.url === "https://client.example/a2a/push"),
      "the push",
    );
    const sent = hooks.sent.find((entry) => entry.url === "https://client.example/a2a/push");
    if (sent === undefined) throw new Error("no push was sent");
    const timestamp = sent.headers[WEBHOOK_HEADERS.timestamp] ?? "";
    expect(sent.headers["content-type"]).toBe("application/a2a+json");
    expect(sent.headers["x-a2a-notification-token"]).toBe(pushToken);
    expect(sent.headers[WEBHOOK_HEADERS.signature]).toBe(
      `v1=${createHmac("sha256", pushToken).update(`${timestamp}.${sent.body}`).digest("hex")}`,
    );
    const id = sent.headers[STANDARD_WEBHOOK_HEADERS.id] ?? "";
    expect(sent.headers[STANDARD_WEBHOOK_HEADERS.signature]).toBe(
      `v1,${createHmac("sha256", pushToken).update(`${id}.${timestamp}.${sent.body}`).digest("base64")}`,
    );
    const body = z.object({ task: TaskSchema }).parse(JSON.parse(sent.body));
    expect(body.task).toMatchObject({ id: task.id, status: { state: "TASK_STATE_CANCELED" } });
  });
});
