import {
  AI_KEY_PATTERN,
  AiGatewayResponseSchema,
  ExportAiConfigSchema,
  STUDIO_COPY,
} from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPgliteAppDatabase, type AppDatabase } from "../db";
import { handleAiGateway, handleAiKeys, handleAiPreflight } from "./ai-api";
import { AiKeyCreatedSchema, AiKeysViewSchema } from "./ai/views";
import { AI_PROJECT, AI_SITE_ORIGIN, aiTestProject } from "./ai/testing/fixtures";
import { STUDIO_OFF, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

const PATH = `/api/studio/projects/${AI_PROJECT}/ai-keys`;

let app: AppDatabase;
beforeAll(async () => {
  app = await createPgliteAppDatabase();
}, 120_000);
afterAll(async () => {
  await app.close();
});

function keysRequest(
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Request {
  return studioTestRequest(PATH, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("AI keys and the gateway behind their flag", () => {
  it("are not available while the flag is off, and give no CORS grant", async () => {
    const keys = await handleAiKeys(
      keysRequest("POST", { origins: [AI_SITE_ORIGIN] }),
      AI_PROJECT,
      studioTestDeps(null),
      STUDIO_OFF,
    );
    expect(keys.status).toBe(404);
    expect(await errorCode(keys)).toBe("not_available");
    const gateway = await handleAiGateway(
      keysRequest("POST", {}),
      studioTestDeps(null),
      STUDIO_OFF,
    );
    expect(gateway.status).toBe(404);
    expect(AiGatewayResponseSchema.parse(await gateway.json())).toMatchObject({ ok: false });
    const preflight = handleAiPreflight(
      studioTestRequest("/api/studio/ai/v1", { method: "OPTIONS" }),
      STUDIO_OFF,
    );
    expect(preflight.status).toBe(404);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("read the real project store once it is built: an unknown project is not found", async () => {
    const response = await handleAiKeys(
      keysRequest("GET"),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
    );
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("not_found");
  });
});

describe("AI keys", () => {
  it("creates a key once, with the filled delegate-ai.json, the expiry and the head rule", async () => {
    const t = await aiTestProject({ guest: true });
    const response = await handleAiKeys(
      keysRequest(
        "POST",
        { origins: [AI_SITE_ORIGIN, AI_SITE_ORIGIN] },
        {
          origin: "https://delegate.example",
          "x-forwarded-host": "delegate.example",
          "x-forwarded-proto": "https",
        },
      ),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const created = AiKeyCreatedSchema.parse(await response.json());
    expect(created.secret).toMatch(AI_KEY_PATTERN);
    expect(created.key.origins).toEqual([AI_SITE_ORIGIN]);
    expect(created.key.prefix).toBe(created.secret.slice(0, 12));
    const project = await t.memory.store.getProject(AI_PROJECT);
    expect(created.key.expiresAt).toBe(project?.expiresAt);
    expect(created.followsHead).toBe(STUDIO_COPY.aiKeyFollowsHead);
    expect(ExportAiConfigSchema.parse(created.config)).toEqual({
      v: 1,
      gateway: "https://delegate.example/api/studio/ai/v1",
      projectId: AI_PROJECT,
      key: created.secret,
    });
    expect(JSON.stringify(await t.memory.store.listAiKeys(AI_PROJECT))).not.toContain(
      created.secret,
    );

    const answered = await handleAiGateway(
      new Request("https://delegate.example/api/studio/ai/v1", {
        method: "POST",
        headers: {
          origin: AI_SITE_ORIGIN,
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.7",
        },
        body: JSON.stringify({
          credential: { via: "key", key: created.secret },
          featureId: "assistant",
          input: "Capital of Peru?",
        }),
      }),
      studioTestDeps(app),
      STUDIO_ON,
      t.gatewayParts(() =>
        Promise.resolve({
          ok: true,
          output: { kind: "answer", text: "Not on these pages.", refused: true, citations: [] },
          servedBy: { provider: "code", model: "refusal" },
        }),
      ),
    );
    expect(AiGatewayResponseSchema.parse(await answered.json()).ok).toBe(true);
    expect(answered.headers.get("access-control-allow-origin")).toBe(AI_SITE_ORIGIN);
  });

  it("does not fill delegate-ai.json on a deployment without https, and says why", async () => {
    const t = await aiTestProject();
    const response = await handleAiKeys(
      keysRequest("POST", { origins: [AI_SITE_ORIGIN] }),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    const created = AiKeyCreatedSchema.parse(await response.json());
    expect(created.config).toBeNull();
    expect(created.configNote).toContain("https");
  });

  it.each([
    ["an http origin", { origins: ["http://dogs.example"] }],
    [
      "four origins",
      {
        origins: [
          "https://a.example",
          "https://b.example",
          "https://c.example",
          "https://d.example",
        ],
      },
    ],
    ["an origin with a path", { origins: ["https://dogs.example/shop"] }],
    ["an extra field", { origins: [AI_SITE_ORIGIN], projectId: AI_PROJECT }],
    ["Delegate's own origin", { origins: ["http://localhost:3000"] }],
  ])("refuses %s", async (_name, body) => {
    const t = await aiTestProject();
    const response = await handleAiKeys(
      keysRequest("POST", body),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("invalid_request");
  });

  it("refuses a cross-origin create and a project it cannot see", async () => {
    const t = await aiTestProject();
    const cross = await handleAiKeys(
      keysRequest("POST", { origins: [AI_SITE_ORIGIN] }, { origin: "https://attacker.example" }),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(cross.status).toBe(403);
    const missing = await handleAiKeys(
      keysRequest("GET"),
      "99999999-9999-4999-8999-999999999999",
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(missing.status).toBe(404);
  });

  it("lists prefixes, origins and expiry with today's usage, and revokes", async () => {
    const t = await aiTestProject({ guest: true });
    const listed = await handleAiKeys(
      keysRequest("GET"),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    const view = AiKeysViewSchema.parse(await listed.json());
    expect(view.keys).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/keyHash|dpk_[A-Za-z0-9_-]{8}_/);
    expect(view.usage).toMatchObject({ guest: true, today: { used: 0, limit: 100 } });
    const revoked = await handleAiKeys(
      keysRequest("DELETE", { keyId: t.keyRecord.id }),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(revoked.status).toBe(204);
    expect((await t.memory.store.listAiKeys(AI_PROJECT))[0]?.revokedAt).not.toBeNull();
    const unknown = await handleAiKeys(
      keysRequest("DELETE", { keyId: "00000000-0000-4000-8000-00000000ffff" }),
      AI_PROJECT,
      studioTestDeps(app),
      STUDIO_ON,
      t.keyParts,
    );
    expect(unknown.status).toBe(404);
  });

  it("caps live keys per project", async () => {
    const t = await aiTestProject();
    const statuses: number[] = [];
    for (let index = 0; index < 5; index += 1)
      statuses.push(
        (
          await handleAiKeys(
            keysRequest("POST", { origins: [AI_SITE_ORIGIN] }),
            AI_PROJECT,
            studioTestDeps(app),
            STUDIO_ON,
            t.keyParts,
          )
        ).status,
      );
    expect(statuses).toEqual([201, 201, 201, 201, 409]);
  });
});
