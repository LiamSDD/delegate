import {
  type AwaitStudioShipApproval,
  type FindInstallation,
  holdLease,
  type RunLease,
} from "@delegate/runtime/server";
import {
  type AwaitShipApproval,
  countYields,
  isYieldMarker,
  redactPii,
  type RunEvent,
} from "@delegate/runtime";
import {
  STUDIO_SHIP_MISSION_ID,
  type ContinuationDriver,
  type StudioCodeMissionDeps,
  type StudioMissionDeps,
  type StudioPublicMissionDeps,
} from "@delegate/studio";

import type { AppDatabase } from "./db";
import { type ExecutableMissionId, SHIP_MISSION_ID } from "@/lib/m2-contract";

import type { MissionConnections, MissionRunner } from "./mission-runner";
import { type AwaitPlanApproval, createPlanApprovalWaiter } from "./plan-approval";
import type { RunRegistry } from "./run-registry";
import { createShipApprovalWaiter } from "./ship-approval";
import { studioContinuation } from "./studio/continuation";
import { createStudioShipApprovalWaiter } from "./studio/ship-approval";
import {
  appendEvent,
  type EventDraft,
  isTerminalEventType,
  RunAlreadyTerminalError,
  type RunContext,
} from "./runs";

const MAX_ERROR_MESSAGE = 300;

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
  studio?: StudioMissionDeps;
  awaitStudioShipApproval?: AwaitStudioShipApproval;
  studioCode?: StudioCodeMissionDeps;
  studioPublic?: StudioPublicMissionDeps;
  continuation?: ContinuationDriver;
}

interface Slice {
  yielded: boolean;
  yields: number;
}

const NOT_YIELDED: Slice = { yielded: false, yields: 0 };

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
    if (slice.yielded) await enqueueContinuation(options, slice.yields);
  } finally {
    if (options.onSettled !== undefined)
      await options.onSettled().catch((error: unknown) => {
        console.error("run settle hook failed", options.ctx.runId, publicError(error).message);
      });
  }
}

async function executeLeased(options: ExecuteRunOptions): Promise<Slice> {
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
): Promise<Slice> {
  const { app, ctx, registry } = options;
  const controller = registry.register(ctx.runId);
  const signal =
    leaseSignal === undefined
      ? controller.signal
      : AbortSignal.any([controller.signal, leaseSignal]);
  const progress = { terminal: false, yields: countYields(options.resumeFrom ?? []) };
  const emit = async (draft: EventDraft) => {
    if (progress.terminal || !isHeld()) throw new RunAlreadyTerminalError(ctx.runId);
    const event = await appendEvent(app, ctx, draft);
    if (isTerminalEventType(event.type)) progress.terminal = true;
    if (isYieldMarker(event)) progress.yields += 1;
  };
  const finish = async (draft: EventDraft) => {
    try {
      await appendEvent(app, ctx, draft);
    } catch (error: unknown) {
      if (!(error instanceof RunAlreadyTerminalError)) throw error;
    }
  };

  try {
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
        createPlanApprovalWaiter({ app, ctx, autoApprove: options.autoApprovePlan ?? false }),
      ...(options.missionId === SHIP_MISSION_ID
        ? { awaitShipApproval: options.awaitShipApproval ?? createShipApprovalWaiter({ app, ctx }) }
        : {}),
      ...(options.findInstallation === undefined
        ? {}
        : { findInstallation: options.findInstallation }),
      ...(options.studio === undefined ? {} : { studio: options.studio }),
      ...(options.studioCode === undefined ? {} : { studioCode: options.studioCode }),
      ...(options.studioPublic === undefined ? {} : { studioPublic: options.studioPublic }),
      ...(options.missionId === STUDIO_SHIP_MISSION_ID
        ? {
            awaitStudioShipApproval:
              options.awaitStudioShipApproval ?? createStudioShipApprovalWaiter({ app, ctx }),
          }
        : {}),
    });
    if (result.status === "yielded")
      return { yielded: !progress.terminal && !signal.aborted, yields: progress.yields };
    if (!progress.terminal && !signal.aborted) {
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
    if (!progress.terminal && !signal.aborted && !(error instanceof RunAlreadyTerminalError)) {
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
    registry.unregister(ctx.runId);
  }
  return NOT_YIELDED;
}
