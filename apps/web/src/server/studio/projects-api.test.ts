import { describe, it } from "vitest";

import {
  handleBrowserProbe,
  handleCreateChange,
  handleCreateProject,
  handleGetProject,
  handleGetVersion,
  handleListProjects,
} from "./projects-api";
import { expectStudioStub, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const deps = () => studioTestDeps(null);
const get = () => studioTestRequest("/api/studio/projects");
const post = () => studioTestRequest("/api/studio/projects", { method: "POST" });

describe("projects API, until the store workstream lands", () => {
  it("answers 404 while Studio is off and 501, never a pretend project, when switched on early", async () => {
    await expectStudioStub((env) => handleListProjects(get(), deps(), env));
    await expectStudioStub((env) => handleCreateProject(post(), deps(), env));
    await expectStudioStub((env) => handleGetProject(get(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleCreateChange(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleGetVersion(get(), PROJECT, VERSION, deps(), env));
    await expectStudioStub((env) => handleBrowserProbe(post(), PROJECT, VERSION, deps(), env));
  });
});
