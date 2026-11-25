import { describe, it } from "vitest";

import {
  handleExport,
  handleReportPublication,
  handleRevokePublication,
  handleShipDecision,
  handleStartShip,
} from "./ship-api";
import { expectStudioStub, studioTestDeps, studioTestRequest } from "./testing";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const SLUG = "s".repeat(22);
const deps = () => studioTestDeps(null);
const get = () => studioTestRequest("/api/studio/projects");
const post = () => studioTestRequest("/api/studio/projects", { method: "POST" });

describe("ship API, until the ship workstream lands", () => {
  it("answers 404 while Studio is off and 501, never a pretend export or link, when switched on early", async () => {
    await expectStudioStub((env) => handleExport(get(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleStartShip(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleShipDecision(post(), PROJECT, deps(), env));
    await expectStudioStub((env) => handleReportPublication(post(), SLUG, deps(), env));
    await expectStudioStub((env) => handleRevokePublication(post(), SLUG, deps(), env));
  });
});
