import { describe, it } from "vitest";

import { handleCodeShipDecision, handleStartCodeShip } from "./code-ship-api";
import { expectStudioStub, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const deps = () => studioTestDeps(null);
const post = () => studioTestRequest("/api/studio/code/projects", { method: "POST" });

describe("code go-live API, until the full-stack workstream lands", () => {
  it("answers 404 while Studio is off and 501, never a pretend pull request, when switched on early", async () => {
    await expectStudioStub((env) => handleStartCodeShip(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleCodeShipDecision(post(), RUN, deps(), env));
  });
});
