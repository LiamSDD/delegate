import {
  type AwaitStudioShipApproval,
  type CustomAgentMissionDeps,
  type FindInstallation,
  holdLease,
  type RunLease,
  type ToolApprovalGate,
} from "@delegate/runtime/server";
import {
  type AwaitShipApproval,
  BUILD_BATCH_MISSION_ID,
  type BuildBatchMissionDeps,
  countYields,
  isYieldMarker,
  redactPii,
  type RunEvent,
} from "@delegate/runtime";
import {
  STUDIO_CODE_SHIP_MISSION_ID,
  STUDIO_SHIP_MISSION_ID,
  type ContinuationDriver,
  type StudioCodeMissionDeps,
  type StudioMissionDeps,
  type StudioEmbedMissionDeps,
  type StudioPublicMissionDeps,
} from "@delegate/studio";

import type { AppDatabase } from "./db";
import { type ExecutableMissionId, SHIP_MISSION_ID } from "@/lib/m2-contract";

import { handoffMarkerDraft } from "@/lib/runs/resume";

import { probeAfterRun } from "./health/probe-job";
import { currentSlice, hasRoomForWork, type Slice } from "./invocation";
import type { MissionConnections, MissionRunner } from "./mission-runner";
import { type AwaitPlanApproval, createPlanApprovalWaiter } from "./plan-approval";
import type { RunRegistry } from "./run-registry";
import { createShipApprovalWaiter } from "./ship-approval";
import { studioContinuation } from "./studio/continuation";
import { createStudioShipApprovalWaiter } from "./studio/ship-approval";
import { createToolApprovalGate } from "./tool-approval";
import {
  appendEvent,
  type EventDraft,
  isTerminalEventType,
  RunAlreadyTerminalError,
  type RunContext,
} from "./runs";

const MAX_ERROR_MESSAGE = 300;

const NO_HANDOFF_MISSIONS: ReadonlySet<string> = new Set([
  SHIP_MISSION_ID,
  STUDIO_SHIP_MISSION_ID,
  STUDIO_CODE_SHIP_MISSION_ID,
]);

function publicError(error: unknown): { message: string; redactions: number } {
  const { text, count } = redactPii(error instanceof Error ? error.message : "Unknown error");
  return {
    message: text.length > MAX_ERROR_MESSAGE ? `${text.slice(0, MAX_ERROR_MESSAGE)}…` : text,
    redactions: count,
  };
}

export interface ExecuteRunOptions {
  app: AppDatabase;
  ctx: RunContext;
  missionId: ExecutableMissionId;
  input: Record<string, unknown>;
  runner: MissionRunner;
  registry: RunRegistry;
  autoApprovePlan?: boolean;
  awaitPlanApproval?: AwaitPlanApproval;
  awaitShipApproval?: AwaitShipApproval;
  findInstallation?: FindInstallation;
  lease?: RunLease;
  resumeFrom?: readonly RunEvent[];
  connections?: MissionConnections;
  onSettled?: () => Promise<void>;
  slice?: Slice | null;
  now?: () => number;
  planWait?: { pollMs?: number; inlineWaitMs?: number };
  studio?: StudioMissionDeps;
  awaitStudioShipApproval?: AwaitStudioShipApproval;
  studioCode?: StudioCodeMissionDeps;
  codeShipApprovals?: ToolApprovalGate;
  studioPublic?: StudioPublicMissionDeps;
  studioEmbed?: StudioEmbedMissionDeps;
  customAgent?: CustomAgentMissionDeps;
  buildBatch?: BuildBatchMissionDeps;
  continuation?: ContinuationDriver;
}

export class RunHandoffError extends Error {
  override readonly name = "RunHandoffError";
  constructor(readonly kind: "handoff" | "park") {
    super(
      kind === "park"
        ? "The run is waiting for a plan decision without holding a worker"
        : "The run is handed off to a new invocation",
    );
  }
}

interface SliceOutcome {
  yielded: boolean;
  yields: number;
}

const NOT_YIELDED: SliceOutcome = { yielded: false, yields: 0 };

async function enqueueContinuation(options: ExecuteRunOptions, yields: number): Promise<void> {
  const driver = options.continuation ?? studioContinuation();
  try {
    await driver.enqueue({
      runId: options.ctx.runId,
      reason: "yield",
      attempt: Math.max(1, yields),
    });
  } catch (error: unknown) {
    console.error("continuation enqueue failed", options.ctx.runId, publicError(error).message);
  }
}

export async function executeRun(options: ExecuteRunOptions): Promise<void> {
  try {
    const slice = await executeLeased(options);
    if (slice.yielded && options.missionId !== BUILD_BATCH_MISSION_ID)
      await enqueueContinuation(options, slice.yields);
  } finally {
    if (options.onSettled !== undefined)
      await options.onSettled().catch((error: unknown) => {
        console.error("run settle hook failed", options.ctx.runId, publicError(error).message);
      });
    probeAfterRun(options.app);
  }
}

async function executeLeased(options: ExecuteRunOptions): Promise<SliceOutcome> {
  if (options.lease === undefined) return executeHeld(options, undefined, () => true);
  try {
    const held = await holdLease(options.lease, undefined, (signal, isHeld) =>
      executeHeld(options, signal, isHeld),
    );
    if (!held.acquired) console.warn("run lease held by another worker", options.ctx.runId);
    return held.acquired && !held.lost ? held.value : NOT_YIELDED;
  } catch (error: unknown) {
    console.error("run lease failed", options.ctx.runId, publicError(error).message);
    return NOT_YIELDED;
  }
}

async function executeHeld(
  options: ExecuteRunOptions,
  leaseSignal: AbortSignal | undefined,
  isHeld: () => boolean,
): Promise<SliceOutcome> {
  const { app, ctx, registry } = options;
  const now = options.now ?? Date.now;
  const slice =
    options.lease === undefined ||
    options.slice === null ||
    NO_HANDOFF_MISSIONS.has(options.missionId)
      ? undefined
      : (options.slice ?? currentSlice());
  const controller = registry.register(ctx.runId);
  const handoff = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    handoff.signal,
    ...(leaseSignal === undefined ? [] : [leaseSignal]),
  ]);
  const progress: {
    terminal: boolean;
    stopped: RunHandoffError["kind"] | null;
    yields: number;
  } = {
    terminal: false,
    stopped: null,
    yields: countYields(options.resumeFrom ?? []),
  };
  const inflight = new Set<Promise<unknown>>();
  const emit = async (draft: EventDraft) => {
    if (progress.terminal || progress.stopped !== null || !isHeld())
      throw new RunAlreadyTerminalError(ctx.runId);
    const appending = appendEvent(app, ctx, draft);
    inflight.add(appending);
    try {
      const event = await appending;
      if (isTerminalEventType(event.type)) progress.terminal = true;
      if (isYieldMarker(event)) progress.yields += 1;
    } finally {
      inflight.delete(appending);
    }
  };
  const finish = async (draft: EventDraft) => {
    try {
      await appendEvent(app, ctx, draft);
    } catch (error: unknown) {
      if (!(error instanceof RunAlreadyTerminalError)) throw error;
    }
  };
  const ended = () => progress.terminal;
  const stop = async (kind: RunHandoffError["kind"]) => {
    if (progress.stopped !== null || progress.terminal) return;
    progress.stopped = kind;
    try {
      await Promise.allSettled([...inflight]);
      if (kind === "handoff" && !ended() && isHeld() && slice !== undefined)
        await finish(
          handoffMarkerDraft({ elapsedMs: now() - slice.startedAt, budgetMs: slice.budgetMs }),
        );
    } finally {
      handoff.abort(new RunHandoffError(kind));
    }
  };
  const park = async (): Promise<never> => {
    await stop("park");
    throw new RunHandoffError("park");
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (slice !== undefined) {
      if (!hasRoomForWork(now(), slice)) {
        await stop("handoff");
        return NOT_YIELDED;
      }
      timer = setTimeout(
        () => {
          void stop("handoff").catch((error: unknown) => {
            console.error("run hand-off failed", ctx.runId, publicError(error).message);
          });
        },
        Math.max(0, slice.handoffAt - now()),
      );
      timer.unref();
    }
    const result = await options.runner({
      runId: ctx.runId,
      missionId: options.missionId,
      input: options.input,
      emit,
      signal,
      scope: { workspaceId: ctx.workspaceId, userId: ctx.userId },
      ...(options.resumeFrom === undefined ? {} : { resumeFrom: options.resumeFrom }),
      ...(options.connections === undefined ? {} : { connections: options.connections }),
      planApprover:
        options.autoApprovePlan === true
          ? { type: "system", id: "auto-approve" }
          : { type: "guest", id: ctx.userId },
      awaitPlanApproval:
        options.awaitPlanApproval ??
        createPlanApprovalWaiter({
          app,
          ctx,
          autoApprove: options.autoApprovePlan ?? false,
          ...options.planWait,
          ...(options.lease === undefined ? {} : { park }),
        }),
      ...(options.missionId === SHIP_MISSION_ID
        ? { awaitShipApproval: options.awaitShipApproval ?? createShipApprovalWaiter({ app, ctx }) }
        : {}),
      ...(options.findInstallation === undefined
        ? {}
        : { findInstallation: options.findInstallation }),
      ...(options.studio === undefined ? {} : { studio: options.studio }),
      ...(options.studioCode === undefined ? {} : { studioCode: options.studioCode }),
      ...(options.studioPublic === undefined ? {} : { studioPublic: options.studioPublic }),
      ...(options.studioEmbed === undefined ? {} : { studioEmbed: options.studioEmbed }),
      ...(options.customAgent === undefined ? {} : { customAgent: options.customAgent }),
      ...(options.buildBatch === undefined ? {} : { buildBatch: options.buildBatch }),
      ...(options.missionId === STUDIO_SHIP_MISSION_ID
        ? {
            awaitStudioShipApproval:
              options.awaitStudioShipApproval ?? createStudioShipApprovalWaiter({ app, ctx }),
          }
        : {}),
      ...(options.missionId === STUDIO_CODE_SHIP_MISSION_ID
        ? {
            codeShipApprovals:
              options.codeShipApprovals ?? createToolApprovalGate({ app, ctx, signal }),
          }
        : {}),
    });
    if (result.status === "yielded")
      return {
        yielded: !progress.terminal && !signal.aborted && progress.stopped === null,
        yields: progress.yields,
      };
    if (!progress.terminal && !signal.aborted && progress.stopped === null) {
      await finish(
        result.status === "completed"
          ? { type: "run.completed", payload: { summary: "The mission reported completion." } }
          : {
              type: "run.failed",
              payload: {
                error: { code: "mission_failed", message: "The mission reported a failure." },
              },
            },
      );
    }
  } catch (error: unknown) {
    if (
      !progress.terminal &&
      !signal.aborted &&
      progress.stopped === null &&
      !(error instanceof RunAlreadyTerminalError)
    ) {
      const { message, redactions } = publicError(error);
      console.error("run failed", ctx.runId, message);
      await finish({
        type: "run.failed",
        payload: {
          error: { code: "runtime_error", message },
          ...(redactions === 0 ? {} : { redactions }),
        },
      });
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    registry.unregister(ctx.runId);
  }
  return NOT_YIELDED;
}
