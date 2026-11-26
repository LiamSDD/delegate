import {
  AI_ERROR_STATUS,
  AiGatewayResponseSchema,
  ExportAiConfigSchema,
  STUDIO_QUOTAS,
  type ExportAiConfig,
  type QuotaBatchDecision,
  type QuotaDecision,
  type QuotaStore,
  type QuotaTake,
} from "@delegate/studio";
import { runStudioAi } from "@delegate/runtime/server";
import { scriptedProvider, TEST_MODELS_CONFIG, textTurn } from "@delegate/runtime/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createPgliteAppDatabase, type AppDatabase } from "../../db";
import { loadRepoPrompts } from "../../runtime-runner";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  studioTestDeps,
  studioTestRequest,
} from "../testing";
import { handleAiGateway, handleAiPreflight } from "../ai-api";
import type { AiGatewayParts } from "./gateway";
import { AI_SITE_ORIGIN, aiTestProject } from "./testing/fixtures";

let app: AppDatabase;
beforeAll(async () => {
  app = await createPgliteAppDatabase();
}, 120_000);
afterAll(async () => {
  await app.close();
});
const prompts = loadRepoPrompts();

function scriptedRun(
  provider: ReturnType<typeof scriptedProvider>,
): NonNullable<AiGatewayParts["run"]> {
  return (request) =>
    runStudioAi({
      spec: request.spec,
      feature: request.feature,
      input: request.input,
      env: {},
      modelsConfig: TEST_MODELS_CONFIG,
      prompts,
      createProvider: () => provider,
      sleep: () => Promise.resolve(),
    });
}

function relayed(body: unknown, headers: Record<string, string> = {}, ip = "203.0.113.9"): Request {
  return studioTestRequest("/api/studio/ai/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "x-forwarded-for": ip,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function fromSite(body: unknown, origin: string | null, ip = "203.0.113.9"): Request {
  return new Request(`${STUDIO_TEST_ORIGIN}/api/studio/ai/v1`, {
    method: "POST",
    headers: {
      host: "localhost:3000",
      "content-type": "application/json",
      "sec-fetch-site": "cross-site",
      "x-forwarded-for": ip,
      ...(origin === null ? {} : { origin }),
    },
    body: JSON.stringify(body),
  });
}

async function parsed(response: Response) {
  const body = AiGatewayResponseSchema.parse(await response.json());
  expect(response.status).toBe(body.ok ? 200 : AI_ERROR_STATUS[body.error.code]);
  expect(["*", "null"]).not.toContain(response.headers.get("access-control-allow-origin"));
  return body;
}

function answerTurn(text: string) {
  return scriptedProvider("fake", (request) => {
    const user = request.messages.at(-1)?.content ?? "";
    const n = /<source n="(\d)" page="Home · Questions">/.exec(user)?.[1] ?? "1";
    return textTurn(text.replace("{n}", n));
  });
}

describe("the gateway route, switched off and before its parts exist", () => {
  it("answers in its contract shape with no CORS grant when the flag is off", async () => {
    const response = await handleAiGateway(relayed({}), studioTestDeps(null), STUDIO_OFF);
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await parsed(response)).toMatchObject({ ok: false, error: { code: "not_available" } });
    const preflight = handleAiPreflight(
      studioTestRequest("/api/studio/ai/v1", { method: "OPTIONS" }),
      STUDIO_OFF,
    );
    expect(preflight.status).toBe(404);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("says the store is not built yet, in the contract shape, when it is switched on early", async () => {
    const response = await handleAiGateway(relayed({}), studioTestDeps(app), STUDIO_ON);
    const body = await parsed(response);
    expect(body).toMatchObject({ ok: false, error: { code: "not_available" } });
    expect(body.ok ? "" : body.error.message).toContain("not built yet");
  });
});

describe("the gateway route with the memory store and a scripted provider", () => {
  it("answers the workbench preview with a cited answer from the stored spec", async () => {
    const t = await aiTestProject();
    const provider = answerTurn("We walk dogs from 7am to 7pm on weekdays [{n}].");
    const response = await handleAiGateway(
      relayed({
        credential: { via: "preview", token: t.token },
        featureId: "assistant",
        input: "When do you walk dogs?",
      }),
      studioTestDeps(app),
      STUDIO_ON,
      t.gatewayParts(scriptedRun(provider)),
    );
    const body = await parsed(response);
    expect(body).toMatchObject({
      ok: true,
      output: { kind: "answer", refused: false, citations: [{ pageId: "home", blockId: "faq" }] },
      servedBy: { provider: "fake", model: "fake-fast" },
      remainingToday: 199,
    });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(provider.requests).toHaveLength(1);
  });

  it("works with a key from a registered origin only, and never grants * or null", async () => {
    const t = await aiTestProject();
    const provider = answerTurn("Headingley, Hyde Park and Meanwood [{n}].");
    const parts = t.gatewayParts(scriptedRun(provider));
    const body = {
      credential: { via: "key", key: t.key },
      featureId: "assistant",
      input: "Which areas do you cover?",
    };
    const ok = await handleAiGateway(
      fromSite(body, AI_SITE_ORIGIN),
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect((await parsed(ok)).ok).toBe(true);
    expect(ok.headers.get("access-control-allow-origin")).toBe(AI_SITE_ORIGIN);
    for (const origin of ["https://attacker.example", "null", null]) {
      const refused = await handleAiGateway(
        fromSite(body, origin),
        studioTestDeps(app),
        STUDIO_ON,
        parts,
      );
      expect(await parsed(refused)).toMatchObject({
        ok: false,
        error: { code: "origin_not_allowed" },
      });
      expect(refused.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(provider.requests).toHaveLength(1);
  });

  it("refuses a relayed credential without same-origin fetch metadata or with text/plain, before any quota", async () => {
    const t = await aiTestProject();
    const provider = scriptedProvider("fake", []);
    const parts = t.gatewayParts(scriptedRun(provider));
    const call = {
      credential: { via: "preview", token: t.token },
      featureId: "summary",
      input: "Rex loved it.",
    };
    const noMetadata = await handleAiGateway(
      relayed(call, { "sec-fetch-site": "cross-site", origin: "https://attacker.example" }),
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(await parsed(noMetadata)).toMatchObject({
      ok: false,
      error: { code: "origin_not_allowed" },
    });
    const plain = await handleAiGateway(
      relayed(call, { "content-type": "text/plain;charset=UTF-8" }),
      studioTestDeps(app),
      STUDIO_ON,
      parts,
    );
    expect(await parsed(plain)).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    const peek = await t.quotas.take({
      scope: "ai.global.minute",
      subject: "gateway",
      limit: 1,
      windowSeconds: 60,
      cost: 2,
    });
    expect(peek.used).toBe(0);
    expect(provider.requests).toHaveLength(0);
  });

  it("answers a preflight from an https site with its exact origin", () => {
    const response = handleAiPreflight(
      new Request(`${STUDIO_TEST_ORIGIN}/api/studio/ai/v1`, {
        method: "OPTIONS",
        headers: {
          host: "localhost:3000",
          origin: AI_SITE_ORIGIN,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
      STUDIO_ON,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(AI_SITE_ORIGIN);
  });
});

describe("an exported site and its delegate-ai.json", () => {
  async function exportedClient(
    config: ExportAiConfig,
    send: (request: Request) => Promise<Response>,
    input: string,
  ): Promise<{ requested: boolean; text: string }> {
    const checked = ExportAiConfigSchema.parse(config);
    if (checked.key === null) return { requested: false, text: "AI is not set up for this copy" };
    const response = await send(
      new Request(checked.gateway, {
        method: "POST",
        headers: {
          origin: AI_SITE_ORIGIN,
          host: "delegate.example",
          "content-type": "application/json",
          "sec-fetch-site": "cross-site",
          "x-forwarded-for": "198.51.100.40",
        },
        body: JSON.stringify({
          credential: { via: "key", key: checked.key },
          featureId: "assistant",
          input,
        }),
      }),
    );
    const body = AiGatewayResponseSchema.parse(await response.json());
    return {
      requested: true,
      text: body.ok && body.output.kind === "answer" ? body.output.text : "",
    };
  }

  it("calls the gateway from a registered origin with the key, and makes no request with key null", async () => {
    const t = await aiTestProject();
    const provider = answerTurn("We walk dogs on Saturdays from 9am to 1pm [{n}].");
    const parts = t.gatewayParts(scriptedRun(provider));
    let sent = 0;
    const send = (request: Request) => {
      sent += 1;
      return handleAiGateway(request, studioTestDeps(app), STUDIO_ON, parts);
    };
    const config = {
      v: 1 as const,
      gateway: "https://delegate.example/api/studio/ai/v1",
      projectId: t.spec.projectId,
    };
    const answered = await exportedClient(
      { ...config, key: t.key },
      send,
      "Do you walk dogs on Saturdays?",
    );
    expect(answered).toEqual({
      requested: true,
      text: "We walk dogs on Saturdays from 9am to 1pm [1].",
    });
    const silent = await exportedClient(
      { ...config, key: null },
      send,
      "Do you walk dogs on Saturdays?",
    );
    expect(silent).toEqual({ requested: false, text: "AI is not set up for this copy" });
    expect(sent).toBe(1);
    expect(provider.requests).toHaveLength(1);
  });
});

const rowSchema = z.object({
  ordinal: z.number(),
  scope: z.string(),
  allowed: z.boolean(),
  refused: z.boolean(),
  used: z.number(),
  resets_at: z.union([z.string(), z.date()]),
});

function pgliteQuotas(app: AppDatabase): QuotaStore {
  const asApp = <T>(
    fn: (tx: Parameters<Parameters<AppDatabase["db"]["transaction"]>[0]>[0]) => Promise<T>,
  ) =>
    app.db.transaction(async (tx) => {
      await tx.execute(sql`set local role delegate_app`);
      return fn(tx);
    });
  const iso = (value: string | Date) => new Date(value).toISOString();
  const store: QuotaStore = {
    async take(input: QuotaTake): Promise<QuotaDecision> {
      const batch = await store.takeAll([input]);
      return (
        batch.decisions[0] ?? {
          allowed: false,
          scope: input.scope,
          used: 0,
          limit: input.limit,
          resetsAt: new Date().toISOString(),
        }
      );
    },
    async takeAll(takes: readonly QuotaTake[]): Promise<QuotaBatchDecision> {
      const result = await asApp((tx) =>
        tx.execute(sql`select * from take_studio_quotas(${JSON.stringify(takes)}::jsonb)`),
      );
      const rows = z
        .object({ rows: z.array(rowSchema) })
        .parse(result)
        .rows.sort((a, b) => a.ordinal - b.ordinal);
      const decisions = rows.map((row, index) => ({
        allowed: row.allowed,
        scope: takes[index]?.scope ?? "ai.global.day",
        used: row.used,
        limit: takes[index]?.limit ?? 1,
        resetsAt: iso(row.resets_at),
      }));
      const refusedAt = rows.findIndex((row) => row.refused);
      return {
        allowed: rows.every((row) => row.allowed),
        refused: refusedAt === -1 ? null : (decisions[refusedAt] ?? null),
        decisions,
      };
    },
    storageBytes: () => Promise.resolve(0),
  };
  return store;
}

describe("the gateway's quotas on PGlite", () => {
  it(
    "refuses a caller over its per-address limit without moving either global counter",
    { timeout: 60_000 },
    async () => {
      const quotas = pgliteQuotas(app);
      const t = await aiTestProject({ now: () => new Date(), quotas });
      const provider = scriptedProvider("fake", () => textTurn('{"text":"A happy dog."}'));
      const parts = t.gatewayParts(scriptedRun(provider));
      const body = {
        credential: { via: "preview", token: t.token },
        featureId: "summary",
        input: "Rex loved the walk.",
      };
      const intoMinute = Date.now() % 60_000;
      if (intoMinute > 40_000)
        await new Promise((resolve) => setTimeout(resolve, 60_500 - intoMinute));
      const results: string[] = [];
      for (let index = 0; index < 13; index += 1) {
        const response = await handleAiGateway(
          relayed(body, {}, "203.0.113.50"),
          studioTestDeps(app),
          STUDIO_ON,
          parts,
        );
        const parsedBody = await parsed(response);
        results.push(parsedBody.ok ? "ok" : parsedBody.error.code);
      }
      expect(results.slice(0, 10)).toEqual(Array<string>(10).fill("ok"));
      expect(results.slice(10)).toEqual(["quota_exhausted", "quota_exhausted", "quota_exhausted"]);
      const peek = (scope: "ai.global.minute" | "ai.global.day") =>
        quotas.take({
          scope,
          subject: "gateway",
          limit: 1,
          windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
          cost: 2,
        });
      expect((await peek("ai.global.minute")).used).toBe(10);
      expect((await peek("ai.global.day")).used).toBe(10);
      expect(provider.requests).toHaveLength(10);
    },
  );
});
