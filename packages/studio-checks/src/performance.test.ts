import { cpus, loadavg } from "node:os";

import { blockCount, STUDIO_LIMITS } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { createSpecChecker } from "./checker/checker";
import { createPublishGate } from "./gate/gate";
import { runtime, TEST_CATALOGUE } from "./testing/fixtures";
import { largestProject } from "./testing/largest";

const BUDGET_MS = 50;
const RUNS = 15;
const WARMUP = 10;

describe("the largest allowed project", () => {
  it("is checked and gated in under 50 ms", () => {
    const compiled = largestProject();
    expect(blockCount(compiled.spec)).toBe(STUDIO_LIMITS.blocks);
    expect(compiled.spec.datasets.map((dataset) => dataset.rows)).toEqual([2_000, 2_000]);
    expect(compiled.manifest.totalBytes).toBeGreaterThan(STUDIO_LIMITS.outputBytes * 0.8);
    expect(compiled.manifest.totalBytes).toBeLessThanOrEqual(STUDIO_LIMITS.outputBytes);

    const checker = createSpecChecker(TEST_CATALOGUE, runtime());
    const gate = createPublishGate();
    const once = () => {
      const report = checker.check({
        spec: compiled.spec,
        files: compiled.files,
        manifest: compiled.manifest,
        datasets: compiled.datasets ?? new Map(),
        round: 0,
      });
      const verdict = gate.evaluate({
        spec: compiled.spec,
        files: compiled.files,
        manifest: compiled.manifest,
        report,
      });
      return { report, verdict };
    };
    const { report, verdict } = once();
    expect(
      report.results.filter((result) => result.status === "fail").map((result) => result.evidence),
    ).toEqual([]);
    expect(verdict.findings.filter((finding) => finding.severity === "block")).toEqual([]);
    for (let run = 0; run < WARMUP; run += 1) once();

    const timings: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const started = performance.now();
      once();
      timings.push(performance.now() - started);
    }
    timings.sort((a, b) => a - b);
    const median = timings[Math.floor(RUNS / 2)] ?? Number.POSITIVE_INFINITY;
    const fastest = timings[0] ?? Number.POSITIVE_INFINITY;
    const loadPerCore = (loadavg()[0] ?? 0) / Math.max(1, cpus().length);
    const contended = loadPerCore > 1;
    console.warn(
      `studio-checks: check + gate of ${String(compiled.manifest.totalBytes)} bytes, ${String(STUDIO_LIMITS.blocks)} blocks, 2 x 2,000 rows: median ${median.toFixed(1)} ms, fastest ${fastest.toFixed(1)} ms over ${String(RUNS)} runs (load ${loadPerCore.toFixed(2)} per core${contended ? ", so the fastest run is the measure" : ""})`,
    );
    expect(contended ? fastest : median).toBeLessThan(BUDGET_MS);
  });
});
