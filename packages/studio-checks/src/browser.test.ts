import { VerificationReportSchema, type BrowserProbe } from "@delegate/studio";
import { sampleSpec } from "@delegate/studio/testing";
import { describe, expect, it } from "vitest";

import { createSpecChecker } from "./checker/checker";
import { check, compile, injectIntoMain, TEST_CATALOGUE } from "./testing/fixtures";

const checker = createSpecChecker(TEST_CATALOGUE);

function probe(outputHash: string, overrides: Partial<BrowserProbe> = {}): BrowserProbe {
  return {
    outputHash,
    width: 390,
    consoleErrors: 0,
    overflowing: false,
    readyMs: 420,
    interactions: [{ blockId: "contact", name: "Send request", passed: true }],
    ...overrides,
  };
}

const passing = () => check(compile(sampleSpec()));
const failing = () => check(injectIntoMain(compile(sampleSpec()), "<script>alert(1)</script>"));

function browserStatuses(report: ReturnType<typeof check>) {
  return report.results
    .filter((result) => result.tier === "browser")
    .map((result) => `${result.id}:${result.status}`);
}

describe("browser-reported results", () => {
  it("pass: a clean probe adds three browser results and marks the report as reported", () => {
    const report = passing();
    const probed = checker.withBrowserProbe(report, probe(report.outputHash));
    expect(VerificationReportSchema.parse(probed)).toEqual(probed);
    expect(browserStatuses(probed)).toEqual([
      "browser.console-errors:pass",
      "browser.overflow:pass",
      "browser.interactions:pass",
    ]);
    expect(probed.browser).toBe("reported");
    expect(probed.gate).toBe(report.gate);
    expect(probed.results.filter((result) => result.tier === "static")).toEqual(report.results);
    expect(probed.results.find((result) => result.tier === "browser")?.evidence).toMatch(
      /Reported by your own browser/,
    );
  });

  it("fail: console errors, overflow and a dead button are shown as warnings that never touch the gate", () => {
    const report = passing();
    const probed = checker.withBrowserProbe(
      report,
      probe(report.outputHash, {
        consoleErrors: 3,
        overflowing: true,
        interactions: [{ blockId: "contact", name: "Send request", passed: false }],
      }),
    );
    expect(browserStatuses(probed)).toEqual([
      "browser.console-errors:warn",
      "browser.overflow:warn",
      "browser.interactions:warn",
    ]);
    expect(probed.gate).toBe("pass");
    expect(probed.results.every((result) => result.tier === "static" || !result.fixable)).toBe(
      true,
    );
  });

  it("edge: no interactions is skipped, and a second probe replaces the first", () => {
    const report = passing();
    const once = checker.withBrowserProbe(report, probe(report.outputHash, { consoleErrors: 2 }));
    const twice = checker.withBrowserProbe(once, probe(report.outputHash, { interactions: [] }));
    expect(browserStatuses(twice)).toEqual([
      "browser.console-errors:pass",
      "browser.overflow:pass",
      "browser.interactions:skipped",
    ]);
    expect(
      twice.summary.passed + twice.summary.failed + twice.summary.warned + twice.summary.skipped,
    ).toBe(twice.results.length);
  });

  it("hostile: a stale probe for other bytes changes nothing", () => {
    const report = failing();
    const stale = checker.withBrowserProbe(report, probe("f".repeat(64)));
    expect(stale).toEqual(report);
    expect(stale.browser).toBe("not_reported");
  });

  it("hostile: a forged all-clear probe on a failing report cannot change the gate", () => {
    const report = failing();
    expect(report.gate).toBe("fail");
    const forged = checker.withBrowserProbe(report, probe(report.outputHash));
    expect(forged.gate).toBe("fail");
    expect(forged.results.filter((result) => result.tier === "static")).toEqual(report.results);
  });

  it("hostile: a malformed probe is ignored, and the gate always follows the static results", () => {
    const report = failing();
    const malformed = {
      ...probe(report.outputHash),
      consoleErrors: -1,
      gate: "pass",
    } as unknown as BrowserProbe;
    expect(checker.withBrowserProbe(report, malformed)).toEqual(report);
    const tampered = { ...report, gate: "pass" as const };
    const probed = checker.withBrowserProbe(tampered, probe(report.outputHash));
    expect(probed.gate).toBe("fail");
    expect(
      probed.results.some((result) => result.tier === "static" && result.status === "fail"),
    ).toBe(true);
  });
});
