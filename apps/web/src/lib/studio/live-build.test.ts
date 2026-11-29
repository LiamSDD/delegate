import { parseRunEvent, yieldMarkerDraft, type RunEvent } from "@delegate/runtime";
import { describe, expect, it } from "vitest";

import { liveBuild } from "./live-build";
import { FIXTURE_V1, scaffoldSpec } from "./testing/fixtures";

const RUN = "55555555-5555-4555-8555-555555555501";
const HASH = "a".repeat(64);
let seq = 0;

function event(draft: Record<string, unknown>): RunEvent {
  seq += 1;
  return parseRunEvent({
    runId: RUN,
    seq,
    at: new Date(1e12 + seq * 1000).toISOString(),
    ...draft,
  });
}

function unit(id: number, kind: string, source: string, extra: Record<string, unknown> = {}) {
  return event({
    type: "studio.unit.settled",
    payload: {
      unitId: `u_${String(id).padStart(24, "0")}`,
      step: kind === "compose" ? "compose" : kind === "brief" ? "brief" : "fill",
      kind,
      source,
      attempts: source === "model" ? 1 : 4,
      modelsTried: source === "model" ? 1 : 2,
      failures: source === "model" ? [] : ["no_json", "schema_invalid"],
      ops: [],
      ...extra,
    },
  });
}

const created = () =>
  event({
    type: "run.created",
    payload: {
      workspaceId: "w",
      missionId: "studio",
      input: {},
      actor: { type: "guest", id: "g" },
      budget: { maxTokens: 1, maxMicroUsd: 0 },
    },
  });

describe("live build progress from the event log", () => {
  it("waits with nothing to show before the first unit", () => {
    seq = 0;
    const view = liveBuild([created()], scaffoldSpec());
    expect(view.phase).toBe("waiting");
    expect(view.blocks).toBeNull();
    expect(view.units.settled).toBe(0);
  });

  it("counts n of m blocks, which by a model and which by code, and the arriving check report", () => {
    seq = 0;
    const events = [
      created(),
      event({ type: "step.started", stepId: "compose", payload: {} }),
      unit(1, "compose", "model", {
        ops: [
          {
            op: "add_block",
            pageId: "home",
            block: { id: "services", type: "features", slots: {}, source: "default" },
          },
          { op: "set_variant", pageId: "home", blockId: "hero", variant: "split" },
        ],
      }),
      event({
        type: "step.completed",
        stepId: "compose",
        payload: { outcome: "succeeded", summary: "ok", artifactIds: [] },
      }),
      event({ type: "step.started", stepId: "fill", payload: {} }),
      unit(2, "fill", "model", { target: { pageId: "home", blockId: "hero" } }),
      unit(2, "fill", "model", { target: { pageId: "home", blockId: "hero" } }),
    ];
    const filling = liveBuild(events, scaffoldSpec());
    expect(filling.phase).toBe("fill");
    expect(filling.blocks).toEqual({ total: 2, settled: 1, model: 1, code: 0, user: 0 });
    expect(filling.pending.map((block) => block.blockId)).toEqual(["services"]);
    expect(filling.steps.find((step) => step.id === "compose")?.status).toBe("done");

    const checked = liveBuild(
      [
        ...events,
        unit(3, "fill", "default", { target: { pageId: "home", blockId: "services" } }),
        event({
          type: "studio.checks.reported",
          stepId: "check",
          payload: {
            specHash: HASH,
            outputHash: HASH,
            round: 0,
            summary: { passed: 7, failed: 2, warned: 0, skipped: 0 },
            gate: "fail",
            failing: [],
            artifactId: "a1",
          },
        }),
      ],
      scaffoldSpec(),
    );
    expect(checked.blocks).toEqual({ total: 2, settled: 2, model: 1, code: 1, user: 0 });
    expect(checked.checks?.summary.failed).toBe(2);
    expect(checked.units).toMatchObject({ settled: 3, model: 2, code: 1, failures: 2 });
    expect(checked.recent[0]?.target).toBe("home/services");
    expect(checked.recent[0]?.label).toMatch(/ on Home$/);
    expect(checked.recent[0]?.label).not.toContain("home/services");
    expect(checked.recent.at(-1)?.label).toBe("Pages and blocks");
  });

  it("shows a committed version, a yielded run and a failed run as they are", () => {
    seq = 0;
    const base = [created(), unit(1, "scaffold", "default")];
    const commit = event({
      type: "studio.version.committed",
      payload: {
        projectId: "11111111-1111-4111-8111-111111111111",
        versionId: FIXTURE_V1,
        number: 1,
        parentVersionId: null,
        specHash: HASH,
        outputHash: HASH,
        kitVersion: "0.0.1",
        mode: "mixed",
        status: "partial",
        blocks: { total: 2, model: 1, default: 1, user: 0, sample: 0 },
      },
    });
    expect(liveBuild([...base, commit], null).version).toMatchObject({
      number: 1,
      status: "partial",
    });
    expect(liveBuild(base, null).units.settled).toBe(0);

    const marker = yieldMarkerDraft(RUN, { settled: 3, remaining: 5, elapsedMs: 240_000 });
    const yielded = liveBuild([...base, event(marker)], null);
    expect(yielded.phase).toBe("yielded");

    const failed = liveBuild(
      [
        ...base,
        event({
          type: "run.failed",
          payload: { error: { code: "internal", message: "Compile failed" } },
        }),
      ],
      null,
    );
    expect(failed.phase).toBe("failed");
    expect(failed.error).toBe("Compile failed");
  });
});
