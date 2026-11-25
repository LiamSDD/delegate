import { describe, expect, it } from "vitest";

import { handleContinue, handleSweep } from "./continuation-api";
import { READ_TRIGGERED_DRIVER, studioContinuation } from "./continuation";
import { expectStudioStub, studioTestDeps, studioTestRequest } from "./testing";

const RUN = "11111111-1111-4111-8111-111111111111";

describe("continuation, until the durability workstream lands", () => {
  it("answers 404 while Studio is off and 501 when switched on early", async () => {
    const deps = () => studioTestDeps(null);
    await expectStudioStub((env) =>
      handleContinue(studioTestRequest("/x", { method: "POST" }), deps(), env),
    );
    await expectStudioStub((env) => handleSweep(studioTestRequest("/x"), deps(), env));
  });

  it("keeps read-triggered resume as the baseline driver: nothing is enqueued anywhere", async () => {
    const driver = studioContinuation();
    expect(driver.name).toBe(READ_TRIGGERED_DRIVER);
    expect(
      await driver.enqueue({
        runId: RUN,
        workspaceId: RUN,
        userId: RUN,
        reason: "yield",
        attempt: 1,
      }),
    ).toEqual({ accepted: false });
  });
});
