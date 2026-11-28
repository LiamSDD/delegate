import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseModelsConfig, type RunEventDraft } from "@delegate/runtime";
import { TEST_MODELS_CONFIG } from "@delegate/runtime/testing";
import { describe, expect, it } from "vitest";

import {
  FALLBACK_BUSY_PROVIDER,
  FALLBACK_GONE_PROVIDER,
  fallbackProblems,
  failingFetch,
  runFallbackSmoke,
  withFailingLeaders,
} from "./fallback-smoke";

const tmp = () => mkdtempSync(join(tmpdir(), "fallback-smoke-"));

function event(type: string, payload: Record<string, unknown> = {}): RunEventDraft {
  return { runId: "r", type, payload } as RunEventDraft;
}

const fallback = event("model.fallback", {
  role: "planner",
  from: { provider: FALLBACK_GONE_PROVIDER, model: "gone" },
  to: { provider: FALLBACK_BUSY_PROVIDER, model: "busy" },
  reason: "model_unavailable",
});
const completed = event("run.completed", {});
const artifact = event("artifact.created", { artifactId: "a", kind: "brief", content: { x: 1 } });

describe("runFallbackSmoke", () => {
  it("runFallbackSmoke completes every smoke mission with the first two entries failing", async () => {
    const lines = await runFallbackSmoke(tmp());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((l) => !l.ok)).toEqual([]);
    expect(lines.every((l) => l.detail.includes("model.fallback"))).toBe(true);
  }, 120_000);
});

describe("withFailingLeaders", () => {
  it("puts a gone entry and a busy entry ahead of every role and keeps the rest in order", () => {
    const config = withFailingLeaders(TEST_MODELS_CONFIG);
    for (const role of ["planner", "worker", "fast"] as const) {
      expect(config.roles[role].map((entry) => entry.provider)).toEqual([
        FALLBACK_GONE_PROVIDER,
        FALLBACK_BUSY_PROVIDER,
        ...TEST_MODELS_CONFIG.roles[role].map((entry) => entry.provider),
      ]);
    }
    expect(() => parseModelsConfig(config)).not.toThrow();
  });
});

describe("failingFetch", () => {
  it("answers 410 for the gone entry, 429 once for the busy entry, then forwards", async () => {
    const forwarded: string[] = [];
    const fetchImpl = failingFetch((input) => {
      forwarded.push(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(new Response("ok"));
    }, "https://scripted.test/v1");
    expect((await fetchImpl("https://gone.fallback.test/v1/chat/completions")).status).toBe(410);
    expect((await fetchImpl("https://gone.fallback.test/v1/chat/completions")).status).toBe(410);
    expect((await fetchImpl("https://busy.fallback.test/v1/chat/completions")).status).toBe(429);
    expect((await fetchImpl("https://busy.fallback.test/v1/chat/completions")).status).toBe(200);
    expect((await fetchImpl("https://scripted.test/v1/chat/completions")).status).toBe(200);
    expect(forwarded).toEqual([
      "https://scripted.test/v1/chat/completions",
      "https://scripted.test/v1/chat/completions",
    ]);
  });
});

describe("fallbackProblems", () => {
  it("accepts a replay that completed through a fallback with the baseline's artifacts", () => {
    expect(fallbackProblems([artifact, completed], [fallback, artifact, completed])).toEqual([]);
  });

  it("rejects a replay with no model.fallback event", () => {
    expect(fallbackProblems([artifact, completed], [artifact, completed])).toEqual([
      "no model.fallback event",
    ]);
  });

  it("rejects a replay that did not complete", () => {
    expect(fallbackProblems([completed], [fallback, event("run.failed", {})])).toContain(
      "the mission did not complete",
    );
  });

  it("rejects a replay whose plan fell back to the default plan", () => {
    const planned = (source: string) => event("plan.proposed", { version: 1, source, steps: [] });
    expect(
      fallbackProblems([planned("planner"), completed], [fallback, planned("default"), completed]),
    ).toContain("a plan settled from the default because of the injected failures");
  });

  it("rejects a replay whose artifacts differ from the baseline", () => {
    const other = event("artifact.created", { artifactId: "a", kind: "brief", content: { x: 2 } });
    expect(fallbackProblems([artifact, completed], [fallback, other, completed])).toContain(
      "artifacts differ from the run without failures",
    );
  });

  it("rejects a replay with more units settled from a default than the baseline", () => {
    const unit = (source: string) => event("studio.unit.settled", { source });
    expect(
      fallbackProblems([unit("model"), completed], [fallback, unit("default"), completed]),
    ).toContain("1 unit(s) settled from a default because of the injected failures");
  });

  it("rejects a replay with more failed steps than the baseline", () => {
    expect(
      fallbackProblems(
        [completed],
        [fallback, event("step.completed", { outcome: "failed" }), completed],
      ),
    ).toContain("1 step(s) failed that did not fail without the injected failures");
  });
});
