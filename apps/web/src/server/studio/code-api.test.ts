import { describe, expect, it } from "vitest";

import {
  handleCodeChange,
  handleCreateCodeProject,
  handleGetCodeProject,
  handleSandboxUsage,
} from "./code-api";
import { studioCodeMissionDeps } from "./code-deps";
import { expectStudioStub, STUDIO_ON, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const deps = () => studioTestDeps(null);
const get = () => studioTestRequest("/api/studio/code/projects");
const post = () => studioTestRequest("/api/studio/code/projects", { method: "POST" });

describe("code tier API, until the code-tier workstream lands", () => {
  it("answers 404 while Studio is off and 501, never a pretend build, when switched on early", async () => {
    await expectStudioStub((env) => handleCreateCodeProject(post(), deps(), env));
    await expectStudioStub((env) => handleGetCodeProject(get(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleCodeChange(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleSandboxUsage(get(), deps(), env));
  });

  it("gives no mission dependencies until the code tier is ready", async () => {
    const ctx = { runId: RUN, workspaceId: PROJECT, userId: RUN };
    expect(await studioCodeMissionDeps(null as never, ctx, STUDIO_ON)).toBeUndefined();
  });
});
