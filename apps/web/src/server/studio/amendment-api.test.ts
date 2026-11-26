import { describe, expect, it } from "vitest";

import {
  handleCodeChange,
  handleCreateCodeProject,
  handleGetCodeProject,
  handleSandboxUsage,
} from "./code-api";
import { studioCodeMissionDeps } from "./code-deps";
import { handleCodeShipDecision, handleStartCodeShip } from "./code-ship-api";
import { handlePublicDecision, handlePublishPublic, handleRemovePublicLink } from "./public-api";
import { studioPublicOrigin } from "./public-origin";
import { expectStudioStub, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const deps = () => studioTestDeps(null);
const get = () => studioTestRequest("/api/studio/code/projects");
const post = () => studioTestRequest("/api/studio/code/projects", { method: "POST" });
const PUBLIC_ORIGIN = { STUDIO_PUBLIC_ORIGIN: "http://127.0.0.1:3100" };

describe("code tier and go-live APIs, until their workstreams land", () => {
  it("answer 404 while Studio is off and 501, never a pretend build or pull request, when switched on early", async () => {
    await expectStudioStub((env) => handleCreateCodeProject(post(), deps(), env));
    await expectStudioStub((env) => handleGetCodeProject(get(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleCodeChange(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleSandboxUsage(get(), deps(), env));
    await expectStudioStub((env) => handleStartCodeShip(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleCodeShipDecision(post(), RUN, deps(), env));
  });

  it("give no mission dependencies until the code tier is ready", async () => {
    const ctx = { runId: RUN, workspaceId: PROJECT, userId: RUN };
    expect(await studioCodeMissionDeps(null as never, ctx, STUDIO_ON)).toBeUndefined();
  });
});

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
