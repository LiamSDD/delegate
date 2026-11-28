import { BUILD_START_CHILD_TOOL, CAPABILITIES, evaluate } from "@delegate/policy";
import { type CodeTemplateId } from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { runPlannedMission, type PlannedRunOptions } from "../../agent/mission-runner";
import { missionClock } from "../../agent/pacing";
import { FatalStepError, type StepExecutor, type SubAgentResult } from "../../agent/subagent";
import { gatedEmitter } from "../../durable/yield";
import { type BuildItemOutcome, type RunEvent, type RunEventDraft } from "../../events";
import { type PromptFile } from "../../prompts";
import {
  BUILD_BATCH_CAPABILITIES,
  BUILD_BATCH_PLANNING_HINTS,
  BUILD_BATCH_STEP_IDS,
  buildBatchPlan,
} from "./plan";
import {
  BUILD_BATCH_MISSION_ID,
  BUILD_BATCH_REPORT_KIND,
  BUILD_QUEUE_TTL_MS,
  BuildBatchReportSchema,
  buildWaitMarkerDraft,
  foldBuildBatch,
  isOpenBuildItem,
  type BuildBatchInput,
  type BuildBatchItem,
  type BuildBatchItemView,
  type BuildBatchReport,
} from "./schema";

export const BUILD_BATCH_CONCURRENCY = 2;
export const BUILD_BATCH_RETRY_FLOOR_MS = 60_000;
export const BUILD_BATCH_TARGET_MS = 60_000;

export const BUILD_BATCH_COPY = {
  waiting: (position: number) => `Waiting for a build slot (position ${String(position)}).`,
  building: "Building…",
  open: "Open build",
  busy: "Busy right now, try again in a minute.",
  expired: "This build waited 24 hours for a slot and did not start. Start it again when you like.",
  notAvailable: "Building from suggestions is not available on this deployment yet.",
} as const;

export const BUILD_BATCH_NOT_AVAILABLE = {
  code: "build_batch_not_available",
  message: BUILD_BATCH_COPY.notAvailable,
} as const;

export type BuildQueueStatus = "queued" | "claimed" | "started" | BuildItemOutcome;

export interface BuildQueueEntry {
  key: string;
  position: number;
  status: BuildQueueStatus;
  childRunId: string | null;
  attempts: number;
  nextAttemptAt: Date;
  createdAt: Date;
}

const OPEN_QUEUE_STATUSES: ReadonlySet<BuildQueueStatus> = new Set([
  "queued",
  "claimed",
  "started",
]);

export function buildBatchDue(
  entries: readonly BuildQueueEntry[],
  now: Date,
  settledChildren: ReadonlySet<string>,
  concurrency: number = BUILD_BATCH_CONCURRENCY,
): boolean {
  const open = entries.filter((entry) => OPEN_QUEUE_STATUSES.has(entry.status));
  if (open.length === 0) return true;
  const running = open.filter((entry) => entry.status === "started");
  if (running.some((entry) => entry.childRunId === null || settledChildren.has(entry.childRunId)))
    return true;
  const waiting = open.filter((entry) => entry.status !== "started");
  const at = now.getTime();
  if (waiting.some((entry) => at - entry.createdAt.getTime() >= BUILD_QUEUE_TTL_MS)) return true;
  return (
    running.length < Math.max(1, concurrency) &&
    waiting.some((entry) => entry.nextAttemptAt.getTime() <= at)
  );
}

export interface BuildQueueStore {
  enqueue(keys: readonly string[]): Promise<number>;
  claimNext(): Promise<BuildQueueEntry | null>;
  requeue(key: string, nextAttemptAt: Date): Promise<void>;
  markStarted(key: string, childRunId: string): Promise<void>;
  markSettled(key: string, status: BuildItemOutcome): Promise<void>;
}

export interface BuildRefusal {
  code: string;
  retryAt: string;
}

export interface BuildStartFailure {
  code: string;
  message: string;
}

export type BuildStartResult =
  | { childRunId: string; projectId: string; templateId: CodeTemplateId }
  | { refused: BuildRefusal }
  | { failed: BuildStartFailure };

export type BuildChildStatus = "running" | "verified" | "partial" | "failed";

export interface BuildBatchMissionDeps {
  queue: BuildQueueStore;
  startBuild(item: BuildBatchItem, position: number): Promise<BuildStartResult>;
  childStatus(childRunId: string): Promise<BuildChildStatus>;
  concurrency?: number;
}

export interface BuildBatchRunDependencies {
  ctx: RunContext;
  input: BuildBatchInput;
  deps: BuildBatchMissionDeps | undefined;
  plannerPrompt: PromptFile;
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export class BuildBatchYield extends FatalStepError {
  constructor() {
    super("yielded", "Waiting for build slots; the batch continues in a new invocation");
  }
}

const SYSTEM_ACTOR = { type: "system", id: BUILD_BATCH_MISSION_ID } as const;

function result(summary: string, artifacts: string[] = []): SubAgentResult {
  return { summary: summary.slice(0, 1000), findings: [], sources: [], confidence: 1, artifacts };
}

function queuedTimes(events: readonly RunEventDraft[]): Map<string, number> {
  const times = new Map<string, number>();
  for (const event of events) {
    const at = (event as { at?: unknown }).at;
    if (event.type === "build.item.queued" && typeof at === "string")
      times.set(event.payload.key, Date.parse(at));
  }
  return times;
}

function outcomeCounts(items: readonly BuildBatchItemView[]): BuildBatchReport["counts"] {
  const count = (status: BuildItemOutcome) => items.filter((item) => item.status === status).length;
  return {
    verified: count("verified"),
    partial: count("partial"),
    failed: count("failed"),
    expired: count("expired"),
  };
}

function describeCounts(counts: BuildBatchReport["counts"]): string {
  return [
    `${String(counts.verified)} verified`,
    `${String(counts.partial)} partial`,
    `${String(counts.failed)} failed`,
    `${String(counts.expired)} expired`,
  ].join(", ");
}

export function createBuildBatchMission(
  run: Omit<BuildBatchRunDependencies, "deps" | "plannerPrompt"> & {
    deps: BuildBatchMissionDeps;
    yieldNow: (progress: { settled: number; remaining: number }) => Promise<never>;
  },
) {
  const { ctx, input, deps } = run;
  const emit = ctx.emitter.emit.bind(ctx.emitter);
  const runId = ctx.runId;
  const now = () => ctx.now().getTime();
  const concurrency = Math.max(1, deps.concurrency ?? BUILD_BATCH_CONCURRENCY);
  const queuedAt = queuedTimes(run.priorEvents ?? []);
  const items = new Map(input.items.map((item) => [item.key, item]));
  const fold = () => foldBuildBatch(ctx.emitter.history()).items;
  const viewOf = (key: string) => fold().find((item) => item.key === key);
  let report: BuildBatchReport | undefined;

  const settle = async (
    key: string,
    status: BuildItemOutcome,
    childRunId: string | undefined,
    stepId: string,
  ) => {
    await emit({
      runId,
      type: "build.item.settled",
      stepId,
      payload: { key, status, ...(childRunId === undefined ? {} : { childRunId }) },
    });
    await deps.queue.markSettled(key, status);
  };

  const mayStartChild = async (item: BuildBatchItem, position: number): Promise<boolean> => {
    const decision = evaluate(ctx.policies, {
      workspaceId: ctx.workspaceId,
      runId,
      stepId: "dispatch",
      actor: SYSTEM_ACTOR,
      tool: BUILD_START_CHILD_TOOL,
      capability: CAPABILITIES.artifactWrite,
      grantedCapabilities: [...BUILD_BATCH_CAPABILITIES],
      argsSummary: `code build ${String(position)} of ${String(input.items.length)} from ${item.source.kind} ${item.key}`,
      dataClassification: ctx.classification,
      estimatedCostMicroUsd: 0,
      spentRunMicroUsd: ctx.budget.spent().microUsd,
      spentDayMicroUsd: 0,
    });
    await emit({
      runId,
      type: "policy.decided",
      stepId: "dispatch",
      payload: {
        tool: BUILD_START_CHILD_TOOL,
        decision: decision.decision,
        policyId: decision.policyId,
        reason: decision.reason.slice(0, 500),
      },
    });
    return decision.decision === "allow";
  };

  const expireOverdue = async (): Promise<boolean> => {
    let changed = false;
    for (const item of fold()) {
      if (item.status !== "queued") continue;
      const since = queuedAt.get(item.key);
      if (since === undefined || now() - since < BUILD_QUEUE_TTL_MS) continue;
      await settle(item.key, "expired", undefined, "dispatch");
      changed = true;
    }
    return changed;
  };

  const pollChildren = async (): Promise<boolean> => {
    let changed = false;
    for (const item of fold()) {
      if (item.status !== "started" || item.childRunId === undefined) continue;
      const status = await deps.childStatus(item.childRunId).catch(() => "running" as const);
      if (status === "running") continue;
      await settle(item.key, status, item.childRunId, "dispatch");
      changed = true;
    }
    return changed;
  };

  const startDue = async (): Promise<{ changed: boolean; refused: boolean }> => {
    let changed = false;
    for (;;) {
      const running = fold().filter((item) => item.status === "started").length;
      if (running >= concurrency) return { changed, refused: false };
      const claimed = await deps.queue.claimNext();
      if (claimed === null) return { changed, refused: false };
      const view = viewOf(claimed.key);
      const item = items.get(claimed.key);
      if (view === undefined || item === undefined) {
        await deps.queue.markSettled(claimed.key, "failed");
        continue;
      }
      if (view.status === "started") {
        if (view.childRunId !== undefined)
          await deps.queue.markStarted(claimed.key, view.childRunId);
        continue;
      }
      if (view.status !== "queued") {
        await deps.queue.markSettled(claimed.key, view.status);
        continue;
      }
      if (!(await mayStartChild(item, view.position))) {
        await settle(item.key, "failed", undefined, "dispatch");
        changed = true;
        continue;
      }
      const started = await deps.startBuild(item, view.position);
      if ("failed" in started) {
        await emit({
          runId,
          type: "agent.message",
          stepId: "dispatch",
          agentId: "dispatcher",
          payload: { text: started.failed.message.slice(0, 500) },
        });
        await settle(item.key, "failed", undefined, "dispatch");
        changed = true;
        continue;
      }
      if ("refused" in started) {
        const floor = now() + BUILD_BATCH_RETRY_FLOOR_MS;
        const asked = Date.parse(started.refused.retryAt);
        const retryAt = new Date(Number.isFinite(asked) ? Math.max(asked, floor) : floor);
        await deps.queue.requeue(item.key, retryAt);
        for (const waiting of fold())
          if (waiting.status === "queued" && waiting.key !== item.key)
            await deps.queue.requeue(waiting.key, retryAt);
        await emit({
          runId,
          type: "agent.message",
          stepId: "dispatch",
          agentId: "dispatcher",
          payload: { text: BUILD_BATCH_COPY.waiting(view.position) },
        });
        return { changed, refused: true };
      }
      await emit({
        runId,
        type: "build.item.started",
        stepId: "dispatch",
        payload: {
          key: item.key,
          childRunId: started.childRunId,
          projectId: started.projectId,
          templateId: started.templateId,
        },
      });
      await deps.queue.markStarted(item.key, started.childRunId);
      changed = true;
    }
  };

  const queueStep: StepExecutor = {
    id: BUILD_BATCH_STEP_IDS[0],
    role: "analyst",
    modelRole: "fast",
    capabilities: [...BUILD_BATCH_CAPABILITIES],
    description: "Queue every chosen suggestion",
    required: true,
    async run() {
      await deps.queue.enqueue(input.items.map((item) => item.key));
      const known = new Set(fold().map((item) => item.key));
      for (const [index, item] of input.items.entries()) {
        if (known.has(item.key)) continue;
        queuedAt.set(item.key, now());
        await emit({
          runId,
          type: "build.item.queued",
          stepId: "queue",
          payload: { key: item.key, position: index + 1 },
        });
      }
      return result(`Queued ${String(input.items.length)} builds in order.`);
    },
  };

  const dispatchStep: StepExecutor = {
    id: BUILD_BATCH_STEP_IDS[1],
    role: "engineer",
    modelRole: "fast",
    capabilities: [...BUILD_BATCH_CAPABILITIES],
    description: "Start one code build per item as slots free up",
    needs: ["queue"],
    required: true,
    async run() {
      let refused = false;
      for (;;) {
        const expired = await expireOverdue();
        const started: { changed: boolean; refused: boolean } = refused
          ? { changed: false, refused }
          : await startDue();
        refused = started.refused;
        const polled = await pollChildren();
        if (!expired && !started.changed && !polled) break;
      }
      const current = fold();
      const open = current.filter(isOpenBuildItem).length;
      if (open > 0) return run.yieldNow({ settled: current.length - open, remaining: open });
      return result(`Every build settled: ${describeCounts(outcomeCounts(current))}.`);
    },
  };

  const settleStep: StepExecutor = {
    id: BUILD_BATCH_STEP_IDS[2],
    role: "editor",
    modelRole: "fast",
    capabilities: [...BUILD_BATCH_CAPABILITIES],
    description: "Write the batch report",
    needs: ["dispatch"],
    required: true,
    async run() {
      const current = fold();
      const content = BuildBatchReportSchema.parse({
        sourceRunId: input.sourceRunId,
        items: current.map((item) => ({
          key: item.key,
          position: item.position,
          status: item.status,
          childRunId: item.childRunId ?? null,
        })),
        counts: outcomeCounts(current),
      });
      const artifactId = crypto.randomUUID();
      await emit({
        runId,
        type: "artifact.created",
        stepId: "settle",
        payload: {
          artifactId,
          kind: BUILD_BATCH_REPORT_KIND,
          title: `Build all: ${String(current.length)} builds`,
          version: 1,
          content,
        },
      });
      report = content;
      return result(`Recorded ${String(current.length)} build outcomes.`, [artifactId]);
    },
  };

  return {
    planner: {
      missionId: BUILD_BATCH_MISSION_ID,
      title: "Build all",
      objective: "Start and track one code build per chosen suggestion.",
      input,
      planningHints: BUILD_BATCH_PLANNING_HINTS,
      executors: [queueStep, dispatchStep, settleStep],
      allowedCapabilities: [...BUILD_BATCH_CAPABILITIES],
    },
    defaultPlan: buildBatchPlan(),
    clock: missionClock(ctx, BUILD_BATCH_TARGET_MS),
    fixedPlan:
      "Build all runs a fixed chain (queue, dispatch, settle); no model chooses its steps or its templates.",
    finish: () =>
      Promise.resolve(
        report === undefined
          ? {
              status: "failed" as const,
              error: { code: "build_batch_failed", message: "The batch report was not written." },
            }
          : {
              status: "completed" as const,
              summary: `Build all finished: ${describeCounts(report.counts)}.`,
            },
      ),
  };
}

export async function runBuildBatch(
  options: BuildBatchRunDependencies,
): Promise<"completed" | "failed" | "yielded"> {
  const deps = options.deps;
  if (deps === undefined) {
    await options.ctx.emitter.emit({
      runId: options.ctx.runId,
      type: "run.failed",
      payload: { error: { ...BUILD_BATCH_NOT_AVAILABLE } },
    });
    return "failed";
  }
  const emitter = gatedEmitter(options.ctx.emitter);
  const ctx: RunContext = { ...options.ctx, emitter };
  const state = { yielded: false };
  const mission = createBuildBatchMission({
    ctx,
    input: options.input,
    deps,
    ...(options.priorEvents === undefined ? {} : { priorEvents: options.priorEvents }),
    yieldNow: async (progress) => {
      await emitter.emit(buildWaitMarkerDraft(ctx.runId, progress));
      await emitter.flush();
      state.yielded = true;
      emitter.close();
      throw new BuildBatchYield();
    },
  });
  const status = await runPlannedMission(ctx, mission, {
    plannerPrompt: options.plannerPrompt,
    ...options.run,
  });
  return state.yielded ? "yielded" : status;
}
