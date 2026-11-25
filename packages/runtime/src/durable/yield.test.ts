import { describe, expect, it } from "vitest";

import { parseRunEvent } from "../events";
import {
  countYields,
  endedWithYield,
  sliceExpired,
  YIELD_POLICY_ID,
  yieldMarkerDraft,
} from "./yield";

const at = "2026-11-25T10:00:00.000Z";

describe("durable yield", () => {
  const marker = parseRunEvent({
    ...yieldMarkerDraft("run_1", { settled: 7, remaining: 3, elapsedMs: 240_400 }),
    seq: 9,
    at,
  });
  const resume = parseRunEvent({
    runId: "run_1",
    seq: 10,
    at,
    type: "policy.decided",
    payload: { tool: "run.resume", decision: "allow", policyId: "durable-resume", reason: "x" },
  });

  it("is an ordinary policy.decided event, so old logs and consumers are unaffected", () => {
    expect(marker.type).toBe("policy.decided");
    expect(marker.payload).toMatchObject({
      policyId: YIELD_POLICY_ID,
      decision: "allow",
      reason: expect.stringContaining("7 units kept, 3 to run") as unknown,
    });
  });

  it("is counted apart from worker-lost resumes", () => {
    expect(countYields([marker, resume, marker])).toBe(2);
    expect(endedWithYield([resume, marker])).toBe(true);
    expect(endedWithYield([marker, resume])).toBe(false);
    expect(endedWithYield([])).toBe(false);
  });

  it("expires a slice at its budget", () => {
    let now = 1_000;
    const clock = { startedAt: 1_000, sliceMs: 240_000, now: () => now };
    expect(sliceExpired(clock)).toBe(false);
    now = 241_000;
    expect(sliceExpired(clock)).toBe(true);
  });
});
