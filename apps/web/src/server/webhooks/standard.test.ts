import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { webhookEndpoints, withTenant } from "@delegate/db";
import {
  STANDARD_WEBHOOK_HEADERS,
  standardWebhookSecret,
  standardWebhookSignature,
  verifyWebhook,
  WEBHOOK_HEADERS,
} from "@delegate/sdk";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { INTEROP } from "@/flags";

import type { InteropSwitch } from "../agents/api";
import { type AppDatabase, createPgliteAppDatabase, resolveRepoRoot } from "../db";
import { createRateLimiter, type GuestSession, SESSION_COOKIE, signSession } from "../session";
import type { V1Deps } from "../v1/handlers";
import {
  createBackground,
  createTestWebhooks,
  dispatchV1,
  TEST_ORIGIN,
  TEST_SESSION_SECRET,
  testApiDeps,
  type TestWebhooks,
  testV1Deps,
  v1Request,
  workspaceWithToken,
} from "../v1/testing";
import { resetFlushThrottle } from "./dispatch";
import { WEBHOOK_TESTS_PER_MINUTE } from "./policy";
import { configureWebhooks } from "./runtime";
import { handleAddWebhookEndpoint, handleTestWebhookEndpoint } from "./settings-api";

let app: AppDatabase;
const background = createBackground();
let hooks: TestWebhooks;

const ON: InteropSwitch = { env: {}, flags: { ...INTEROP, standardWebhooks: true } };
const OFF: InteropSwitch = { env: {}, flags: { ...INTEROP, standardWebhooks: false } };

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

beforeEach(() => {
  hooks = createTestWebhooks(background);
  hooks.clock.now = new Date();
  configureWebhooks(hooks.runtime);
  resetFlushThrottle();
});

afterAll(async () => {
  await background.stop();
  configureWebhooks(null);
  await app.close();
});

function v1(interop: InteropSwitch = ON): V1Deps {
  return { ...testV1Deps(app, background), interop };
}

function settingsDeps() {
  return {
    api: testApiDeps(app, background),
    testLimiter: createRateLimiter({ limit: WEBHOOK_TESTS_PER_MINUTE, windowMs: 60_000 }),
  };
}

function settingsRequest(method: string, suffix: string, session: GuestSession, body?: unknown) {
  return new Request(`${TEST_ORIGIN}/settings/webhooks/endpoints${suffix}`, {
    method,
    headers: {
      host: "delegate.example",
      origin: TEST_ORIGIN,
      cookie: `${SESSION_COOKIE}=${signSession(session, TEST_SESSION_SECRET)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const CreatedSchema = z.object({ endpoint: z.object({ id: z.uuid() }), secret: z.string() });
const DeliverySchema = z.object({ delivery: z.object({ id: z.uuid(), status: z.string() }) });

async function testDelivery(session: GuestSession) {
  const added = await handleAddWebhookEndpoint(
    settingsRequest("POST", "", session, {
      url: "https://hooks.example.com/standard",
      events: ["run.completed"],
    }),
    settingsDeps(),
  );
  expect(added.status).toBe(201);
  const created = CreatedSchema.parse(await added.json());
  const sent = await handleTestWebhookEndpoint(
    settingsRequest("POST", `/${created.endpoint.id}/test`, session),
    created.endpoint.id,
    settingsDeps(),
  );
  expect(sent.status).toBe(200);
  const { delivery } = DeliverySchema.parse(await sent.json());
  const [request] = hooks.sent;
  if (request === undefined) throw new Error("no delivery was sent");
  return { secret: created.secret, delivery, request };
}

function referenceSignature(key: Buffer, id: string, timestamp: string, body: string): string {
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

const VectorSchema = z.object({
  source: z.url(),
  key: z.string(),
  msgId: z.string(),
  timestamp: z.number(),
  payload: z.string(),
  expected: z.string(),
});

const HookSchema = z.strictObject({ id: z.uuid(), event: z.string(), targetUrl: z.string() });

async function endpointRows(workspace: GuestSession) {
  return withTenant(app.db, workspace.userId, (tx) =>
    tx
      .select({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        events: webhookEndpoints.events,
      })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.workspaceId, workspace.workspaceId)),
  );
}

describe("Standard Webhooks headers", () => {
  it("a delivery carries both delegate-* and webhook-* headers", async () => {
    hooks.standardHeaders = true;
    const { session } = await workspaceWithToken(app);
    const { secret, delivery, request } = await testDelivery(session);
    const headers = request.headers;
    expect(headers[WEBHOOK_HEADERS.signature]).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(headers[STANDARD_WEBHOOK_HEADERS.id]).toBe(delivery.id);
    expect(headers[STANDARD_WEBHOOK_HEADERS.timestamp]).toBe(headers[WEBHOOK_HEADERS.timestamp]);
    expect(headers[STANDARD_WEBHOOK_HEADERS.signature]).toBe(
      referenceSignature(
        Buffer.from(standardWebhookSecret(secret).slice("whsec_".length), "base64"),
        delivery.id,
        headers[STANDARD_WEBHOOK_HEADERS.timestamp] ?? "",
        request.body,
      ),
    );
    const standardOnly = Object.fromEntries(
      Object.entries(headers).filter(([name]) => !name.startsWith("delegate-")),
    );
    const event = await verifyWebhook({
      payload: request.body,
      headers: standardOnly,
      secret: standardWebhookSecret(secret),
      now: () => request.at.getTime(),
    });
    expect(event.id).toBe(delivery.id);
  });

  it("sends only the delegate-* headers while standardWebhooks is off", async () => {
    hooks.standardHeaders = false;
    const { session } = await workspaceWithToken(app);
    const { request } = await testDelivery(session);
    expect(request.headers[WEBHOOK_HEADERS.signature]).toBeDefined();
    for (const name of Object.values(STANDARD_WEBHOOK_HEADERS))
      expect(request.headers[name], name).toBeUndefined();
  });

  it("the Standard Webhooks signature verifies with the reference algorithm", async () => {
    const vector = VectorSchema.parse(
      JSON.parse(
        readFileSync(
          path.join(resolveRepoRoot(), "packages/sdk/src/fixtures/standard-webhooks-vector.json"),
          "utf8",
        ),
      ),
    );
    expect(
      await standardWebhookSignature(vector.key, vector.msgId, vector.timestamp, vector.payload),
    ).toBe(vector.expected);
    expect(
      referenceSignature(
        Buffer.from(vector.key.slice("whsec_".length), "base64"),
        vector.msgId,
        String(vector.timestamp),
        vector.payload,
      ),
    ).toBe(vector.expected);
  });
});

describe("REST Hook subscriptions", () => {
  it("subscribe creates an endpoint and unsubscribe deletes it; another workspace cannot delete it", async () => {
    const owner = await workspaceWithToken(app);
    const stranger = await workspaceWithToken(app, "other");
    const subscribed = await dispatchV1(
      v1Request("POST", "/hooks", {
        token: owner.token,
        body: {
          target_url: "https://hooks.zapier.example/hooks/standard/123",
          event: "run.failed",
        },
      }),
      v1(),
    );
    expect(subscribed.status).toBe(201);
    const hook = HookSchema.parse(await subscribed.json());
    expect(hook).toMatchObject({
      event: "run.failed",
      targetUrl: "https://hooks.zapier.example/hooks/standard/123",
    });
    expect(subscribed.headers.get("location")).toBe(`/api/v1/hooks/${hook.id}`);
    expect(JSON.stringify(hook)).not.toContain("dlgwh_");
    expect(await endpointRows(owner.session)).toEqual([
      {
        id: hook.id,
        url: "https://hooks.zapier.example/hooks/standard/123",
        events: ["run.failed"],
      },
    ]);

    const foreign = await dispatchV1(
      v1Request("DELETE", `/hooks/${hook.id}`, { token: stranger.token }),
      v1(),
    );
    expect(foreign.status).toBe(404);
    expect(await endpointRows(owner.session)).toHaveLength(1);

    const removed = await dispatchV1(
      v1Request("DELETE", `/hooks/${hook.id}`, { token: owner.token }),
      v1(),
    );
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe("");
    expect(await endpointRows(owner.session)).toEqual([]);
    const again = await dispatchV1(
      v1Request("DELETE", `/hooks/${hook.id}`, { token: owner.token }),
      v1(),
    );
    expect(again.status).toBe(404);
  });

  it("subscribe refuses a private target_url", async () => {
    const { token, session } = await workspaceWithToken(app);
    hooks.dns.set("internal.example", ["10.0.0.7"]);
    for (const target_url of [
      "https://internal.example/hook",
      "http://hooks.example.com/hook",
      "https://169.254.169.254/latest",
    ]) {
      const response = await dispatchV1(
        v1Request("POST", "/hooks", { token, body: { target_url, event: "run.completed" } }),
        v1(),
      );
      expect(response.status, target_url).toBe(400);
      const body = z.object({ error: z.object({ code: z.string() }) }).parse(await response.json());
      expect(body.error.code, target_url).toBe("invalid_url");
    }
    expect(await endpointRows(session)).toEqual([]);
  });

  it("refuses an unknown event and answers not_found while standardWebhooks is off", async () => {
    const { token } = await workspaceWithToken(app);
    const unknown = await dispatchV1(
      v1Request("POST", "/hooks", {
        token,
        body: { target_url: "https://hooks.example.com/x", event: "run.exploded" },
      }),
      v1(),
    );
    expect(unknown.status).toBe(400);
    const off = await dispatchV1(
      v1Request("POST", "/hooks", {
        token,
        body: { target_url: "https://hooks.example.com/x", event: "run.completed" },
      }),
      v1(OFF),
    );
    expect(off.status).toBe(404);
    const unsubscribeOff = await dispatchV1(
      v1Request("DELETE", `/hooks/${crypto.randomUUID()}`, { token }),
      v1(OFF),
    );
    expect(unsubscribeOff.status).toBe(404);
  });
});
