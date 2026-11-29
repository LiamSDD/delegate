import {
  STUDIO_ARTIFACT_KINDS,
  STUDIO_BUDGETS,
  STUDIO_LIMITS,
  type FileUsed,
  type SpecOp,
  type StudioInput,
  type StudioMissionDeps,
  type UnitResult,
} from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import {
  runPlannedMission,
  stepFailure,
  type PlannedMission,
  type PlannedRunOptions,
} from "../../agent/mission-runner";
import { missionClock } from "../../agent/pacing";
import { type StepExecutor, type SubAgentResult } from "../../agent/subagent";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { gatedEmitter, yieldMarkerDraft } from "../../durable/yield";
import { type RunEvent } from "../../events";
import { type PromptFile } from "../../prompts";
import { StudioBuild, StudioYield } from "./build";
import { STUDIO_CAPABILITIES, STUDIO_PLANNING_HINTS, studioPlan } from "./plan";

export { STUDIO_RUN_COPY } from "./build";

export const STUDIO_NOT_AVAILABLE = {
  code: "studio_not_available",
  message: "Studio builds are not available yet on this deployment.",
} as const;

export const STUDIO_FIXED_PLAN =
  "Studio runs a fixed, audited chain (brief, compose, fill, check, fix, finalise); the planner model is not used.";

export interface StudioRunDependencies {
  ctx: RunContext;
  input: StudioInput;
  studio: StudioMissionDeps | undefined;
  prompts: Readonly<Record<string, PromptFile>>;
  hardDeadlineMs?: number;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export type StudioRunStatus = "completed" | "failed" | "yielded";

function done(summary: string, artifacts: readonly string[] = []): SubAgentResult {
  return {
    summary: summary.slice(0, 1000),
    findings: [],
    sources: [],
    confidence: 1,
    artifacts: [...artifacts],
  };
}

function asUserOps(ops: readonly SpecOp[]): SpecOp[] {
  return ops.map((op) => {
    if (op.op === "set_slots" && op.source === "model") return { ...op, source: "user" };
    if (op.op === "add_block" && op.block.source === "model")
      return { ...op, block: { ...op.block, source: "user" } };
    return op;
  });
}

function sources(units: readonly (UnitResult | undefined)[]): { model: number; other: number } {
  const settled = units.filter((unit): unit is UnitResult => unit !== undefined);
  const model = settled.filter((unit) => unit.source === "model").length;
  return { model, other: settled.length - model };
}

function plural(count: number, word: string): string {
  return `${String(count)} ${word}${count === 1 ? "" : "s"}`;
}

function filesSummary(files: readonly FileUsed[]): string {
  const facts = files.reduce((sum, file) => sum + file.facts, 0);
  const used = files.filter((file) => file.facts > 0).length;
  return `Read ${plural(files.length, "attached file")}: ${plural(facts, "fact")} from ${String(used)} reached the build`;
}

export function createStudioMission(build: StudioBuild): PlannedMission {
  const input = build.input;
  const capabilities = [...STUDIO_CAPABILITIES];
  const executor = (
    id: string,
    role: StepExecutor["role"],
    modelRole: StepExecutor["modelRole"],
    description: string,
    run: StepExecutor["run"],
  ): StepExecutor => ({ id, role, modelRole, capabilities, description, run });

  const brief = executor(
    "brief",
    "analyst",
    "fast",
    "Loads the base version and writes the typed product brief.",
    async () => {
      await build.load();
      const files = await build.readAttachments("brief");
      const read = files === undefined ? "" : `${filesSummary(files.files)}. `;
      if (input.mode !== "create")
        return done(
          input.mode === "branch"
            ? "Loaded the version to branch from"
            : `${read}Loaded the version to change`,
        );
      const unitId = build.briefUnitId();
      if (!build.isSettled(unitId)) await build.checkpoint(1);
      const unit = await build.runUnit(build.briefUnit());
      const artifacts = build.hasArtifact(STUDIO_ARTIFACT_KINDS.brief)
        ? []
        : [
            await build.publish(
              STUDIO_ARTIFACT_KINDS.brief,
              "brief",
              `Brief: ${build.brief.name}`,
              build.brief,
            ),
          ];
      const written = `${plural(build.brief.requirements.length, "requirement")}, ${String(build.brief.unsupported.length)} out of scope`;
      return done(
        `${read}${
          unit.source === "model"
            ? `Brief written by a model: ${written}`
            : `Kept the scaffold's brief from the visitor's words: ${written}`
        }`,
        artifacts,
      );
    },
  );

  const compose = executor(
    "compose",
    "builder",
    "planner",
    "Chooses pages and blocks from the kit, or turns a change into typed operations.",
    async () => {
      await build.load();
      if (input.mode === "create") {
        const units: (UnitResult | undefined)[] = [];
        for (const make of build.composeUnits()) {
          const unit = make();
          if (unit === null) continue;
          if (!build.isSettled(unit.unitId)) await build.checkpoint(1);
          units.push(await build.runUnit(unit));
        }
        const { model } = sources(units);
        const blocks = build.working.pages.reduce((sum, page) => sum + page.blocks.length, 0);
        return done(
          model === units.length
            ? `Composed ${plural(build.working.pages.length, "page")} and ${plural(blocks, "block")} from the kit`
            : `Kept the scaffold's structure where no model answered: ${plural(build.working.pages.length, "page")}, ${plural(blocks, "block")}`,
        );
      }
      if (input.mode === "branch") {
        await build.settleUserUnit([]);
        return done("Carried the source version into the new project");
      }
      if (input.ops !== undefined) {
        await build.settleUserUnit(asUserOps(input.ops));
        return done(`Applied ${plural(input.ops.length, "direct edit")}`);
      }
      if (input.restoreVersionId !== undefined) {
        await build.settleUserUnit([]);
        return done("Restored the chosen version");
      }
      const unitId = build.editUnitId();
      if (!build.isSettled(unitId)) await build.checkpoint(1);
      const unit = await build.runUnit(build.editUnit(input.request ?? ""));
      return done(
        unit.source === "model"
          ? `Planned ${plural(unit.ops.length, "operation")} for the change`
          : "No model could plan the change; the project is unchanged",
      );
    },
  );

  const fill = executor(
    "fill",
    "builder",
    "worker",
    "Writes each new or changed block, one block per model call.",
    async () => {
      await build.load();
      const targets = build.fillTargets();
      if (targets.length === 0) return done("No block needed new words");
      await build.runPool(targets.map((ref) => () => build.fillUnit(ref, { kind: "fill" })));
      const units = targets.map((ref) => {
        const unit = build.fillUnit(ref, { kind: "fill" });
        return unit === null ? undefined : build.settledUnit(unit.unitId);
      });
      const { model, other } = sources(units);
      return done(
        `${plural(model, "block")} written by a model, ${String(other)} kept their labelled default`,
      );
    },
  );

  const check = executor(
    "check",
    "critic",
    "fast",
    "Compiles the project and runs the deterministic checks on the exact output.",
    async () => {
      await build.load();
      const reported = await build.check(0);
      const summary = reported.payload.summary;
      return done(
        `${String(summary.passed)} checks passed, ${String(summary.failed)} failed, ${String(summary.warned)} warned`,
        [reported.payload.artifactId],
      );
    },
  );

  const fix = executor(
    "fix",
    "editor",
    "worker",
    "Re-fills only the blocks named by failing checks, at most twice.",
    async () => {
      await build.load();
      const modelChange =
        input.mode === "create" || (input.mode === "change" && input.request !== undefined);
      if (!modelChange || !build.modelsAllowed) return done("No model fixes in this run");
      let fixed = 0;
      for (let round = 1; round <= STUDIO_LIMITS.fixRounds; round += 1) {
        const last = build.latestReport();
        if (last === undefined || last.payload.gate === "pass") break;
        if (last.payload.round >= round) continue;
        const targets = build.fixTargets(last);
        if (targets.length === 0 || build.ledger.callsLeft("fix") < 2) break;
        await build.runPool(
          targets.map((ref) => () => build.fillUnit(ref, { kind: "fix", round, report: last })),
        );
        fixed += targets.length;
        await build.check(round);
      }
      const latest = build.latestReport()?.payload;
      if (latest === undefined) return done("No checks to fix");
      return done(
        latest.gate === "pass"
          ? fixed === 0
            ? "Every check passed; nothing to fix"
            : `Fixed ${plural(fixed, "block")}; every check passes`
          : `${plural(latest.summary.failed, "check")} still open after ${plural(build.fixRounds, "fix round")}`,
      );
    },
  );

  const finalise = executor(
    "finalise",
    "editor",
    "fast",
    "Commits the immutable version with its hashes, fill sources and check summary.",
    async () => {
      await build.load();
      const outcome = await build.finalise();
      build.outcome = outcome;
      return done(outcome.kind === "refused" ? outcome.message : outcome.summary);
    },
  );

  const executors = [brief, compose, fill, check, fix, finalise];
  return {
    planner: {
      missionId: "studio",
      title: "Studio",
      objective:
        input.mode === "create"
          ? "Turn the visitor's description into a real, checked first version of their site or app."
          : input.mode === "branch"
            ? "Branch the chosen version into a new project."
            : "Apply the requested change as one new, checked version.",
      input,
      planningHints: STUDIO_PLANNING_HINTS,
      executors,
      allowedCapabilities: capabilities,
    },
    defaultPlan: studioPlan(input.mode),
    clock: missionClock(build.ctx, STUDIO_BUDGETS.sliceMs),
    fixedPlan: STUDIO_FIXED_PLAN,
    finish: (outcome) => {
      const result = build.outcome;
      if (result === undefined)
        return Promise.resolve({ status: "failed", error: stepFailure(outcome, "finalise") });
      if (result.kind === "refused")
        return Promise.resolve({
          status: "failed",
          error: { code: result.code, message: result.message },
        });
      return Promise.resolve({ status: "completed", summary: result.summary });
    },
  };
}

export async function runStudio(deps: StudioRunDependencies): Promise<StudioRunStatus> {
  const studio = deps.studio;
  if (studio === undefined) {
    await deps.ctx.emitter.emit({
      runId: deps.ctx.runId,
      type: "run.failed",
      payload: { error: { ...STUDIO_NOT_AVAILABLE } },
    });
    return "failed";
  }
  const plannerPrompt = deps.prompts.planner;
  if (plannerPrompt === undefined) throw new Error("The planner prompt is not loaded");
  const emitter = gatedEmitter(deps.ctx.emitter);
  const ctx: RunContext = { ...deps.ctx, emitter };
  const state = { yielded: false };
  const build: StudioBuild = new StudioBuild({
    ctx,
    input: deps.input,
    studio,
    prompts: deps.prompts,
    priorEvents: deps.priorEvents ?? [],
    existingArtifacts: deps.existingArtifacts ?? [],
    sliceMs: Math.min(STUDIO_BUDGETS.sliceMs, deps.hardDeadlineMs ?? STUDIO_BUDGETS.sliceMs),
    yieldNow: async (progress) => {
      await emitter.emit(
        yieldMarkerDraft(ctx.runId, { ...progress, elapsedMs: build.elapsedMs() }),
      );
      await emitter.flush();
      state.yielded = true;
      emitter.close();
      throw new StudioYield();
    },
  });
  try {
    const status = await runPlannedMission(ctx, createStudioMission(build), {
      plannerPrompt,
      ...deps.run,
    });
    return state.yielded ? "yielded" : status;
  } finally {
    if (!state.yielded)
      await studio.store.releaseRun(deps.input.projectId, ctx.runId).catch(() => undefined);
  }
}
