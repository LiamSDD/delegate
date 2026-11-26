import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isYieldMarker, resolveChain } from "@delegate/runtime";
import { loadModelsConfig } from "@delegate/runtime/server";
import { STUDIO_COPY } from "@delegate/studio";
import { afterAll, describe, expect, it } from "vitest";

import { parseEventLog } from "../event-log";
import { runDir, trialFile } from "../judge/agreement-store";
import { EvalResultFileSchema } from "../results";
import { resultFilePath, runEval, type RunEvalOptions, type TrialRecord } from "../runner";
import { scriptedEvalDeps } from "../testing/scripted-deps";
import { SCRIPTED_STUDIO_MODELS, STUDIO_LATE, armModelsConfig, studioMission } from "./studio";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function options(overrides: Partial<RunEvalOptions> = {}): RunEvalOptions {
  const dir = mkdtempSync(join(tmpdir(), "studio-mission-"));
  dirs.push(dir);
  return {
    mission: "studio",
    trials: 1,
    audience: "public-demo",
    offline: false,
    concurrency: 4,
    baseline: false,
    judge: true,
    resultsDir: dir,
    threshold: 0.05,
    ...overrides,
  };
}

const cases = studioMission.loadCases();

describe("studio eval adapter", { timeout: 240_000 }, () => {
  it("passes every hard grader on every case and arm with the scripted provider", async () => {
    const records: TrialRecord[] = [];
    const summary = await runEval(
      options(),
      scriptedEvalDeps({ onTrial: (record) => records.push(record) }),
    );
    expect(records).toHaveLength(cases.length);
    const failures = records.flatMap((record) =>
      record.hardFailures.map((kind) => `${record.caseId}: ${kind}`),
    );
    expect(failures).toEqual([]);
    expect(summary.overall.errored).toBe(0);
    expect(new Set(records.map((record) => record.caseId))).toEqual(
      new Set(cases.map((evalCase) => evalCase.id)),
    );
  });

  it("writes a result file with 95% intervals for both chains and the late arm, then replays it", async () => {
    const run = options({ trials: 3, judge: false });
    const live = await runEval(run, scriptedEvalDeps());
    const file = EvalResultFileSchema.parse(
      JSON.parse(readFileSync(resultFilePath(run.resultsDir, live), "utf8")) as unknown,
    );
    expect(file.trialsPerCase).toBe(3);
    const metrics = file.missionMetrics ?? {};
    for (const arm of ["normal", "degraded"])
      for (const name of [
        "version1_ms",
        "first_preview_ms",
        "model_calls",
        "tokens",
        "yields",
        "fix_rounds",
        "default_share",
      ]) {
        const metric = metrics[`${arm}.${name}`];
        expect(metric, `${arm}.${name}`).toBeDefined();
        expect(metric?.n, `${arm}.${name}`).toBeGreaterThanOrEqual(3);
        expect(metric?.lower, `${arm}.${name}`).not.toBeNull();
        expect(metric?.upper, `${arm}.${name}`).not.toBeNull();
      }
    expect(metrics["late.default_share"]?.mean).toBeGreaterThan(0);
    expect(metrics["late.yields"]?.mean).toBeGreaterThanOrEqual(1);
    for (const row of live.cases) {
      expect(row.passRate.n, row.caseId).toBe(3);
      expect(row.passRate.lower, row.caseId).toBeGreaterThan(0);
    }
    expect(live.overall.hardFailures).toBe(0);

    const replay = await runEval(
      { ...run, offline: true, replayDir: runDir(run.resultsDir, "studio", live.id) },
      scriptedEvalDeps({
        runMission: () => Promise.reject(new Error("replay must not run a mission")),
        resumeMission: () => Promise.reject(new Error("replay must not resume a mission")),
      }),
    );
    expect(replay.mode).toBe("replay");
    expect(replay.cases.map((row) => row.score.mean)).toEqual(
      live.cases.map((row) => row.score.mean),
    );
    expect(replay.overall.missionMetrics).toEqual(live.overall.missionMetrics);
  });

  it("finishes a build that yielded and was woken late in one final slice with labelled defaults", async () => {
    const run = options({ caseIds: ["landing-dog-walker-late"] });
    const records: TrialRecord[] = [];
    const summary = await runEval(
      run,
      scriptedEvalDeps({ onTrial: (record) => records.push(record) }),
    );
    expect(records[0]?.hardFailures).toEqual([]);
    const events = parseEventLog(
      readFileSync(
        trialFile(
          runDir(run.resultsDir, "studio", summary.id),
          "landing-dog-walker-late",
          0,
          "events.jsonl",
        ),
        "utf8",
      ),
    );
    const marker = events.findIndex(isYieldMarker);
    expect(marker).toBeGreaterThan(0);
    const before = events.slice(0, marker);
    const after = events.slice(marker + 1);
    expect(before.some((event) => event.type === "usage.updated")).toBe(true);
    expect(after.some((event) => event.type === "usage.updated")).toBe(false);
    const gap = Date.parse(after[0]?.at ?? "") - Date.parse(events[marker]?.at ?? "");
    expect(gap).toBeGreaterThanOrEqual(STUDIO_LATE.wakeAfterMs);
    const committed = after.find(
      (event) => event.type === "studio.version.committed" && event.payload.status !== "scaffold",
    );
    expect(committed?.type === "studio.version.committed" && committed.payload.mode).toMatch(
      /^(mixed|fallback)$/,
    );
    const completed = after.at(-1);
    expect(completed?.type).toBe("run.completed");
    expect(completed?.type === "run.completed" && completed.payload.summary).toMatch(
      new RegExp(`${STUDIO_COPY.mixed.badge}|${STUDIO_COPY.fallback.badge}`),
    );
    expect(records[0]?.checks.find((check) => check.kind === "final_slice_finished")?.passed).toBe(
      true,
    );
  });

  it("disables the first model each role would use on the degraded arm", () => {
    const scripted = armModelsConfig(SCRIPTED_STUDIO_MODELS, "degraded", {}, "public-demo");
    expect(scripted.roles.planner.map((entry) => entry.model)).toEqual(["planner-b"]);
    expect(scripted.roles.worker.map((entry) => entry.model)).toEqual(["worker-b"]);
    expect(scripted.roles.fast.map((entry) => entry.model)).toEqual(["fast-b"]);
    expect(armModelsConfig(SCRIPTED_STUDIO_MODELS, "normal", {}, "public-demo")).toBe(
      SCRIPTED_STUDIO_MODELS,
    );
    const live = loadModelsConfig();
    const degraded = armModelsConfig(live, "degraded", {}, "public-demo");
    for (const role of ["planner", "worker", "fast"] as const) {
      const context = {
        audience: "public-demo" as const,
        environment: "server" as const,
        classification: "public" as const,
      };
      const first = resolveChain(role, {}, { ...context, config: live })[0];
      const now = resolveChain(role, {}, { ...context, config: degraded });
      if (first === undefined) continue;
      expect(
        now.some((entry) => entry.provider.id === first.provider.id && entry.model === first.model),
      ).toBe(false);
      expect(degraded.roles[role]).toHaveLength(live.roles[role].length - 1);
    }
  });

  it("serves the degraded arm only from the second model of each role", async () => {
    const records: TrialRecord[] = [];
    await runEval(
      options({ caseIds: ["landing-dog-walker-degraded"] }),
      scriptedEvalDeps({ onTrial: (record) => records.push(record) }),
    );
    const models = records.flatMap((record) => record.serving.map((entry) => entry.model));
    expect(models.length).toBeGreaterThan(0);
    expect(models.every((model) => model.endsWith("-b"))).toBe(true);
  });

  it("shows the judge the outline and the words, never markup", async () => {
    const records: TrialRecord[] = [];
    let judged = "";
    await runEval(
      options({ caseIds: ["docs-api"] }),
      scriptedEvalDeps({
        onTrial: (record) => records.push(record),
        judgeCompleter: {
          complete: (request) => {
            judged = request.messages.map((message) => message.content).join("\n");
            return Promise.resolve({
              text: JSON.stringify({
                briefFit: { score: 4, rationale: "ok" },
                specificity: { score: 3, rationale: "ok" },
              }),
              provider: "fixture",
              model: "judge",
            });
          },
        },
      }),
    );
    expect(judged).toContain("Visitor's words: API documentation for the Weatherly REST API");
    expect(judged).toMatch(/## Page Overview/);
    expect(judged).toMatch(/- endpoint \[model, sample\]/);
    expect(judged).not.toMatch(/<[a-z]+[\s>]/);
    expect(records[0]?.judge?.scores).toEqual({ briefFit: 0.75, specificity: 0.5 });
  });

  it("records a setup failure as a failed trial instead of stopping the eval", async () => {
    const records: TrialRecord[] = [];
    await runEval(
      options({ caseIds: ["change-add-section"] }),
      scriptedEvalDeps({
        onTrial: (record) => records.push(record),
        runMission: () => Promise.reject(new Error("model chain down")),
      }),
    );
    expect(records[0]?.outcome).toBe("failed");
    expect(records[0]?.failureCode).toBe("harness_error");
    expect(records[0]?.hardFailures).toContain("run_completed");
  });
});
