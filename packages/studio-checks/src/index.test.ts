import { CHECK_IDS, VerificationReportSchema } from "@delegate/studio";
import { FAKE_CATALOGUE, sampleSpec } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import {
  areChecksReady,
  createPublishGate,
  createSpecChecker,
  packageName,
  STATIC_CHECK_IDS,
} from "./index";
import { check, compile, gate, runtime, TEST_CATALOGUE, trackerSpec } from "./testing/fixtures";

function problems(report: ReturnType<typeof check>): string[] {
  return report.results
    .filter((result) => result.status === "fail" || result.status === "warn")
    .map((result) => `${result.id} ${result.status}: ${result.evidence}`);
}

describe("@delegate/studio-checks", () => {
  it("exposes its package name and says it is ready", () => {
    expect(packageName).toBe("@delegate/studio-checks");
    expect(areChecksReady()).toBe(true);
    expect(createSpecChecker(FAKE_CATALOGUE).checkerVersion).toBeGreaterThan(0);
    expect(createPublishGate().gateVersion).toBeGreaterThan(0);
  });

  it("passes the sample dog-walking landing page, with a result for every static check", () => {
    const compiled = compile(sampleSpec());
    const report = check(compiled);
    expect(VerificationReportSchema.parse(report)).toEqual(report);
    expect(problems(report).filter((line) => line.includes(" fail:"))).toEqual([]);
    expect(report.gate).toBe("pass");
    expect(new Set(report.results.map((result) => result.id))).toEqual(new Set(STATIC_CHECK_IDS));
    expect(STATIC_CHECK_IDS.length).toBe(CHECK_IDS.length - 3);
    expect(report.browser).toBe("not_reported");
    const verdict = gate(compiled, report);
    expect(verdict.findings).toEqual([]);
    expect(verdict.allowed).toBe(true);
  });

  it("passes the sample tracker, whose app block runs its scenarios", () => {
    const compiled = compile(trackerSpec());
    const report = check(compiled, { catalogue: TEST_CATALOGUE, runtime: runtime() });
    expect(problems(report).filter((line) => line.includes(" fail:"))).toEqual([]);
    expect(report.gate).toBe("pass");
    expect(gate(compiled, report).allowed).toBe(true);
  });
});
