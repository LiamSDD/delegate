import { describe, expect, it } from "vitest";

import { handlePublicDecision, handlePublishPublic, handleRemovePublicLink } from "./public-api";
import { studioPublicOrigin } from "./public-origin";
import { expectStudioStub, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const deps = () => studioTestDeps(null);
const post = () => studioTestRequest("/api/studio/projects", { method: "POST" });
const PUBLIC_ORIGIN = { STUDIO_PUBLIC_ORIGIN: "http://127.0.0.1:3100" };

describe("public links API, until the public-links workstream lands", () => {
  it("answers 404 while off and 501 once a separate public origin is configured", async () => {
    await expectStudioStub((env) =>
      handlePublishPublic(post(), PROJECT, deps(), { ...env, ...PUBLIC_ORIGIN }),
    );
    await expectStudioStub((env) =>
      handlePublicDecision(post(), RUN, deps(), { ...env, ...PUBLIC_ORIGIN }),
    );
    await expectStudioStub((env) =>
      handleRemovePublicLink(post(), RUN, deps(), { ...env, ...PUBLIC_ORIGIN }),
    );
  });

  it("stays off with an honest message when no separate origin is configured", async () => {
    const response = await handlePublishPublic(post(), PROJECT, deps(), STUDIO_ON);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "public_origin_unset" } });
  });

  it("refuses Delegate's own origin as the public origin", () => {
    expect(
      studioPublicOrigin("https://delegate.example", {
        NODE_ENV: "production",
        STUDIO_PUBLIC_ORIGIN: "https://delegate.example",
      }),
    ).toEqual({ enabled: false, reason: "same-site" });
    expect(
      studioPublicOrigin("https://delegate.example", {
        NODE_ENV: "production",
        STUDIO_PUBLIC_ORIGIN: "https://delegate-sites.vercel.app",
      }),
    ).toEqual({ enabled: true, origin: "https://delegate-sites.vercel.app" });
  });
});
