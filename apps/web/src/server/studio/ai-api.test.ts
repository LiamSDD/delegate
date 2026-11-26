import { AiGatewayResponseSchema } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { handleAiGateway, handleAiKeys, handleAiPreflight } from "./ai-api";
import { expectStudioStub, STUDIO_OFF, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";

describe("AI gateway, until the AI workstream lands", () => {
  it("answers in its contract shape, with no CORS grant", async () => {
    const response = await handleAiGateway(
      studioTestRequest("/api/studio/ai/v1", { method: "POST" }),
      studioTestDeps(null),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(AiGatewayResponseSchema.parse(await response.json())).toMatchObject({
      ok: false,
      error: { code: "not_available" },
    });
    const preflight = handleAiPreflight(
      studioTestRequest("/api/studio/ai/v1", { method: "OPTIONS" }),
      STUDIO_OFF,
    );
    expect(preflight.status).toBe(404);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("does not hand out keys", async () => {
    await expectStudioStub((env) =>
      handleAiKeys(studioTestRequest("/x", { method: "POST" }), PROJECT, studioTestDeps(null), env),
    );
  });
});
