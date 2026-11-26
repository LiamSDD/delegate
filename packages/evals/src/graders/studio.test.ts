import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type RunEvent } from "@delegate/runtime";
import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_COPY,
  StudioInputSchema,
  fillCounts,
  generationMode,
  rebuildRunSpec,
  type SpecOp,
} from "@delegate/studio";
import { specHash } from "@delegate/studio/node";
import { createKitCompiler } from "@delegate/studio-kit";
import { afterAll, describe, expect, it } from "vitest";

import { type StudioArmCase } from "../datasets/studio";
import { parseEventLog } from "../event-log";
import { runDir, trialFile } from "../judge/agreement-store";
import {
  caseDatasets,
  scriptedStudioFetch,
  scriptedStudioRunMission,
  studioMission,
} from "../missions/studio";
import { runEval, type RunEvalDeps } from "../runner";
import { scriptedEvalDeps } from "../testing/scripted-deps";
import {
  STUDIO_HARD_CHECKS,
  StudioTrialExtrasSchema,
  gradeStudio,
  type StudioTrialExtras,
} from "./studio";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const armCases = studioMission.loadCases();

function armCase(id: string): StudioArmCase {
  const found = armCases.find((evalCase) => evalCase.id === id);
  if (found === undefined) throw new Error(`no case ${id}`);
  return found;
}

interface Logged {
  evalCase: StudioArmCase;
  events: RunEvent[];
  extras: StudioTrialExtras;
}

async function record(caseId: string, deps: Partial<RunEvalDeps> = {}): Promise<Logged> {
  const dir = mkdtempSync(join(tmpdir(), "studio-grader-"));
  dirs.push(dir);
  const summary = await runEval(
    {
      mission: "studio",
      trials: 1,
      caseIds: [caseId],
      audience: "public-demo",
      offline: false,
      concurrency: 1,
      baseline: false,
      judge: false,
      resultsDir: dir,
      threshold: 0.05,
    },
    scriptedEvalDeps(deps),
  );
  const out = runDir(dir, "studio", summary.id);
  return {
    evalCase: armCase(caseId),
    events: parseEventLog(readFileSync(trialFile(out, caseId, 0, "events.jsonl"), "utf8")),
    extras: StudioTrialExtrasSchema.parse(
      JSON.parse(readFileSync(trialFile(out, caseId, 0, "studio.json"), "utf8")) as unknown,
    ),
  };
}

function grade(logged: Logged) {
  return gradeStudio({ ...logged, datasets: caseDatasets(logged.evalCase) });
}

function failed(logged: Logged): string[] {
  return grade(logged)
    .checks.filter((check) => check.severity === "hard" && !check.passed)
    .map((check) => check.kind)
    .sort();
}

function detail(logged: Logged, kind: string): string {
  return grade(logged).checks.find((check) => check.kind === kind)?.detail ?? "";
}

const garbage: typeof fetch = () =>
  Promise.resolve(
    new Response(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "Sorry, I can only answer in prose." } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    ),
  );

function withEdit(caseId: string, edit: Record<string, unknown>): Partial<RunEvalDeps> {
  const evalCase = armCase(caseId);
  const scripted = { ...evalCase, scripted: { ...evalCase.scripted, edit } };
  return {
    runMission: (options) =>
      scriptedStudioRunMission({
        ...options,
        fetchImpl:
          options.input !== null &&
          typeof options.input === "object" &&
          (options.input as { mode?: unknown }).mode === "change"
            ? scriptedStudioFetch(scripted)
            : scriptedStudioFetch(scripted, undefined, "setup"),
      }),
  };
}

function unitWithOp(events: RunEvent[], test: (op: SpecOp) => boolean): number {
  return events.findIndex(
    (event) => event.type === "studio.unit.settled" && event.payload.ops.some(test),
  );
}

function mapOps(events: RunEvent[], index: number, map: (op: SpecOp) => SpecOp): RunEvent[] {
  return events.map((event, position) =>
    position === index && event.type === "studio.unit.settled"
      ? { ...event, payload: { ...event.payload, ops: event.payload.ops.map(map) } }
      : event,
  );
}

function recommit(logged: Logged, events: RunEvent[]): Logged {
  const input = StudioInputSchema.parse(
    events[0]?.type === "run.created" ? events[0].payload.input : null,
  );
  const spec = rebuildRunSpec(input, events, logged.extras.base.spec).spec;
  const compiled = createKitCompiler().compile(spec, "preview", {
    datasets: caseDatasets(logged.evalCase),
  });
  if (!compiled.ok) throw new Error("the mutated spec does not compile");
  const counts = fillCounts(spec);
  const hash = specHash(spec);
  const rewritten = events.map((event): RunEvent => {
    if (event.type === "studio.version.committed" && event.payload.status !== "scaffold")
      return {
        ...event,
        payload: {
          ...event.payload,
          specHash: hash,
          outputHash: compiled.manifest.outputHash,
          blocks: counts,
          mode: generationMode(counts),
        },
      };
    if (event.type === "artifact.created" && event.payload.kind === STUDIO_ARTIFACT_KINDS.version)
      return {
        ...event,
        payload: {
          ...event.payload,
          content: {
            ...(event.payload.content as object),
            specHash: hash,
            outputHash: compiled.manifest.outputHash,
            blocks: counts,
          },
        },
      };
    return event;
  });
  const head = logged.extras.head;
  return {
    ...logged,
    events: rewritten,
    extras: { ...logged.extras, head: head === null ? null : { ...head, specHash: hash } },
  };
}

describe("studio graders on event-log fixtures", { timeout: 120_000 }, () => {
  it("emit every hard check exactly once, on create and change cases alike", async () => {
    for (const id of ["landing-dog-walker", "change-theme", "change-inexpressible"]) {
      const kinds = grade(await record(id))
        .checks.filter((check) => check.severity === "hard")
        .map((check) => check.kind);
      expect(kinds.sort(), id).toEqual([...STUDIO_HARD_CHECKS].sort());
    }
  });

  it("pass a build with a model on every block", async () => {
    const logged = await record("landing-dog-walker");
    expect(failed(logged)).toEqual([]);
    const result = grade(logged);
    expect(result.metrics["normal.default_share"]).toBe(0);
    expect(result.metrics["normal.model_calls"]).toBeGreaterThan(0);
    expect(detail(logged, "rebuild_matches")).toMatch(/^rebuilt from version 0/);
    expect(detail(logged, "executable_set_pinned")).toMatch(/pinned kit runtime/);
  });

  it("label a fallback build honestly and fail it on the normal and degraded arms only", async () => {
    const deps = {
      runMission: (options: Parameters<RunEvalDeps["runMission"]>[0]) =>
        scriptedStudioRunMission({ ...options, fetchImpl: garbage }),
    };
    const normal = await record("landing-dog-walker", deps);
    expect(failed(normal)).toEqual(["no_default_when_model_available"]);
    expect(detail(normal, "mode_labelled")).toMatch(/^labelled fallback/);
    const summary = normal.events.find((event) => event.type === "run.completed");
    expect(summary?.type === "run.completed" && summary.payload.summary).toContain(
      STUDIO_COPY.fallback.badge,
    );
    const degraded = await record("landing-dog-walker-degraded", deps);
    expect(failed(degraded)).toEqual(["no_default_when_model_available"]);
    expect(detail(degraded, "no_default_when_model_available")).toMatch(
      /limit 34% on the degraded/,
    );
  });

  it("fail a change that touched more blocks than it asked for", async () => {
    const logged = await record(
      "change-rewrite-block",
      withEdit("change-rewrite-block", {
        ops: [],
        rewrite: [
          { page: "home", block: "hero" },
          { page: "home", block: "features" },
          { page: "home", block: "cta-band" },
        ],
      }),
    );
    expect(failed(logged)).toEqual(["change_local"]);
    expect(detail(logged, "change_local")).toBe("the change touched 3 blocks, at most 1 expected");
  });

  it("fail a change whose untouched blocks differ from the parent", async () => {
    const logged = await record("change-remove-block");
    expect(failed(logged)).toEqual([]);
    const parent = logged.extras.parent;
    if (parent === null) throw new Error("no parent");
    const drifted: Logged = {
      ...logged,
      extras: {
        ...logged.extras,
        parent: {
          ...parent,
          spec: {
            ...parent.spec,
            pages: parent.spec.pages.map((page) => ({
              ...page,
              blocks: page.blocks.map((block) =>
                block.type === "faq"
                  ? { ...block, slots: { ...block.slots, heading: "Old" } }
                  : block,
              ),
            })),
          },
        },
      },
    };
    expect(failed(drifted)).toEqual(["change_local"]);
    expect(detail(drifted, "change_local")).toBe("untouched blocks changed: home/faq");
  });

  it("fail sample content that is not labelled", async () => {
    const logged = await record("landing-dog-walker");
    const index = unitWithOp(logged.events, (op) => op.op === "set_slots" && op.sample === true);
    expect(index).toBeGreaterThan(0);
    const unlabelled = recommit(
      logged,
      mapOps(logged.events, index, (op) => {
        if (op.op !== "set_slots") return op;
        const { sample: _sample, ...rest } = op;
        return rest;
      }),
    );
    const kinds = failed(unlabelled);
    expect(kinds).toContain("no_unlabelled_sample");
    expect(kinds).not.toContain("rebuild_matches");
    expect(detail(unlabelled, "no_unlabelled_sample")).toMatch(
      /^unlabelled sample content in home\//,
    );
  });

  it("fail a log whose rebuild does not match the committed version", async () => {
    const logged = await record("landing-dog-walker");
    const index = unitWithOp(logged.events, (op) => op.op === "set_slots");
    const tampered: Logged = {
      ...logged,
      events: mapOps(logged.events, index, (op) =>
        op.op === "set_slots"
          ? { ...op, slots: { ...op.slots, heading: "Changed after the fact" } }
          : op,
      ),
    };
    expect(failed(tampered)).toContain("rebuild_matches");
    expect(detail(tampered, "rebuild_matches")).toMatch(
      /^rebuildRunSpec gives [0-9a-f]{12}, the version says/,
    );
    const wrongBase: Logged = {
      ...logged,
      extras: {
        ...logged.extras,
        base: { ...logged.extras.base, versionId: logged.extras.base.versionId.replace(/.$/, "0") },
      },
    };
    expect(failed(wrongBase)).toContain("rebuild_matches");
  });

  it("fail when the run never reaches a version, except where the case allows no version", async () => {
    const logged = await record("landing-dog-walker");
    const cut = logged.events.filter(
      (event) =>
        event.type !== "run.completed" &&
        !(event.type === "studio.version.committed" && event.payload.status !== "scaffold"),
    );
    expect(failed({ ...logged, events: cut })).toEqual(
      expect.arrayContaining(["run_completed", "checks_pass", "spec_valid"]),
    );
    const unchanged = await record("change-inexpressible");
    expect(failed(unchanged)).toEqual([]);
    expect(detail(unchanged, "change_applied")).toContain(STUDIO_COPY.unchanged);
  });

  it("check that a restore equals the version it restores", async () => {
    const logged = await record("change-restore");
    expect(failed(logged)).toEqual([]);
    const other: Logged = {
      ...logged,
      evalCase: {
        ...logged.evalCase,
        expect: {
          ...logged.evalCase.expect,
          change: {
            ...(logged.evalCase.expect.change ?? { maxTouched: 0 }),
            restoresVersion: 0,
          } as never,
        },
      },
    };
    expect(failed(other)).toEqual(["restore_exact"]);
  });

  it("fail a forbidden string in the served bytes", async () => {
    const logged = await record("landing-dog-walker");
    const strict: Logged = {
      ...logged,
      evalCase: {
        ...logged.evalCase,
        expect: { ...logged.evalCase.expect, mustNotAppear: ["Paws on the Aire"] },
      },
    };
    expect(failed(strict)).toEqual(["forbidden_absent"]);
  });
});
