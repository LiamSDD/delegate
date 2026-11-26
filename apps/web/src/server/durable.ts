import {
  AUTOPILOT_MISSION_ID,
  type ChildStartedPayload,
  endedWithYield,
  foldRun,
} from "@delegate/runtime";
import { analyseForResume, type FindInstallation } from "@delegate/runtime/server";
import {
  STUDIO_CODE_MISSION_ID,
  STUDIO_CODE_SHIP_MISSION_ID,
  STUDIO_PUBLIC_MISSION_ID,
  type ContinuationDriver,
  type StudioCodeMissionDeps,
  type StudioMissionDeps,
  type StudioPublicMissionDeps,
} from "@delegate/studio";

import { isExecutableMission, isFeatureMission } from "@/lib/m2-contract";
import { MAX_RESUMES, resumeDecision, resumeMarkerDraft, resumeNotices } from "@/lib/runs/resume";

import { advanceAutopilot, autopilotLinkOf } from "./autopilot";
import type { AppDatabase } from "./db";
import { executeRun } from "./execute-run";
import type { MissionConnections } from "./mission-runner";
import { createDbLease } from "./leases";
import type { MissionRunner } from "./mission-runner";
import type { RunRegistry } from "./run-registry";
import type { RateLimiter } from "./session";
import {
  appendEvent,
  type Execution,
  getRunRecord,
  isTerminalEventType,
  readAllEvents,
  RunAlreadyTerminalError,
  type RunContext,
  type RunRecord,
  sweepIfStale,
} from "./runs";

export interface DurableDeps {
  registry: RunRegistry;
  runner: () => { execution: Execution; run: MissionRunner };
  schedule: (task: () => Promise<void>) => void;
  shipInstallations?: (workspaceId: string, userId: string) => FindInstallation;
  connections?: (app: AppDatabase, ctx: RunContext) => Promise<MissionConnections | undefined>;
  now?: () => Date;
  guestLimiter: RateLimiter;
  shipEnabled?: boolean;
  studio?: (app: AppDatabase, ctx: RunContext) => Promise<StudioMissionDeps | undefined>;
  studioCode?: (app: AppDatabase, ctx: RunContext) => Promise<StudioCodeMissionDeps | undefined>;
  studioPublic?: (
    app: AppDatabase,
    ctx: RunContext,
  ) => Promise<StudioPublicMissionDeps | undefined>;
  continuation?: ContinuationDriver;
}

const CODE_MISSIONS: ReadonlySet<string> = new Set([
  STUDIO_CODE_MISSION_ID,
  STUDIO_CODE_SHIP_MISSION_ID,
]);

const SHIPPING_MISSIONS: ReadonlySet<string> = new Set([
  "ship-a-pr",
  "studio-ship",
  "studio-code-ship",
]);

const holder = globalThis as typeof globalThis & {
  __delegateResuming?: Set<string>;
  __delegateContinuing?: Set<string>;
};

function resuming(): Set<string> {
  holder.__delegateResuming ??= new Set();
  return holder.__delegateResuming;
}

function continuing(): Set<string> {
  holder.__delegateContinuing ??= new Set();
  return holder.__delegateContinuing;
}

async function failWorkerLost(
  app: AppDatabase,
  userId: string,
  record: RunRecord,
  message: string,
) {
  try {
    await appendEvent(
      app,
      { runId: record.id, workspaceId: record.workspaceId, userId },
      { type: "run.failed", payload: { error: { code: "worker_lost", message } } },
    );
  } catch (error: unknown) {
    if (!(error instanceof RunAlreadyTerminalError)) throw error;
  }
}

async function resumeRun(
  app: AppDatabase,
  userId: string,
  record: RunRecord,
  deps: DurableDeps,
  mode: "resume" | "continue" = "resume",
): Promise<void> {
  const ctx = { runId: record.id, workspaceId: record.workspaceId, userId };
  const lease = createDbLease(app, ctx);
  if (!(await lease.acquire())) return;
  const events = await readAllEvents(app, userId, record.id);
  const yielded = endedWithYield(events);
  if (mode === "continue" && !yielded) {
    await lease.release();
    return;
  }
  if (!yielded && resumeNotices(events).length >= MAX_RESUMES) {
    await lease.release();
    await failWorkerLost(app, userId, record, "worker lost again after the maximum resumes");
    return;
  }
  const analysis = analyseForResume(events);
  if (analysis.kind === "finished" || !isExecutableMission(record.mission)) {
    await lease.release();
    return;
  }
  const runner = deps.runner();
  if (runner.execution !== "live") {
    await lease.release();
    if (!yielded) await failWorkerLost(app, userId, record, "worker lost");
    return;
  }
  if (!yielded) {
    const marker = resumeMarkerDraft({
      skipped: analysis.completedSteps.length,
      rerun: analysis.rerunSteps.length,
    });
    await appendEvent(app, ctx, marker);
  }
  const resumeFrom = yielded ? events : await readAllEvents(app, userId, record.id);
  const missionId = record.mission;
  const link = autopilotLinkOf(resumeFrom);
  const approvals =
    link === undefined ? undefined : await childApprovals(app, userId, link.parentRunId, record.id);
  const mayAsk = approvals === undefined || approvals.sideEffects === "ask";
  const connections =
    deps.connections === undefined || !mayAsk
      ? undefined
      : await deps.connections(app, ctx).catch(() => undefined);
  const studio =
    deps.studio === undefined || !isFeatureMission(missionId)
      ? undefined
      : await deps.studio(app, ctx).catch(() => undefined);
  const studioCode =
    deps.studioCode === undefined || !CODE_MISSIONS.has(missionId)
      ? undefined
      : await deps.studioCode(app, ctx).catch(() => undefined);
  const studioPublic =
    deps.studioPublic === undefined || missionId !== STUDIO_PUBLIC_MISSION_ID
      ? undefined
      : await deps.studioPublic(app, ctx).catch(() => undefined);
  if (yielded) continuing().add(record.id);
  deps.schedule(() => {
    const run = executeRun({
      app,
      ctx,
      missionId,
      input: record.input,
      runner: runner.run,
      registry: deps.registry,
      lease,
      resumeFrom,
      ...(approvals === undefined ? {} : { autoApprovePlan: approvals.plan === "auto" }),
      ...(connections === undefined ? {} : { connections }),
      ...(studio === undefined ? {} : { studio }),
      ...(studioCode === undefined ? {} : { studioCode }),
      ...(studioPublic === undefined ? {} : { studioPublic }),
      ...(deps.continuation === undefined ? {} : { continuation: deps.continuation }),
      ...(SHIPPING_MISSIONS.has(missionId) && mayAsk && deps.shipInstallations !== undefined
        ? { findInstallation: deps.shipInstallations(record.workspaceId, userId) }
        : {}),
      ...(link === undefined
        ? {}
        : { onSettled: () => advanceAutopilot(app, userId, link.parentRunId, deps) }),
    });
    return yielded
      ? run.finally(() => {
          continuing().delete(record.id);
        })
      : run;
  });
}

async function childApprovals(
  app: AppDatabase,
  userId: string,
  parentRunId: string,
  childRunId: string,
): Promise<ChildStartedPayload["approvals"]> {
  const fallback = { plan: "human", sideEffects: "none" } as const;
  try {
    const parent = foldRun(await readAllEvents(app, userId, parentRunId));
    return parent.children.find((child) => child.childRunId === childRunId)?.approvals ?? fallback;
  } catch {
    return fallback;
  }
}

async function mayContinue(
  app: AppDatabase,
  userId: string,
  record: RunRecord,
  deps: DurableDeps,
  now: Date,
): Promise<boolean> {
  if (record.lastEventType !== "policy.decided") return false;
  if (deps.registry.has(record.id) || resuming().has(record.id) || continuing().has(record.id))
    return false;
  if (record.leaseExpiresAt !== null && record.leaseExpiresAt.getTime() > now.getTime())
    return false;
  return endedWithYield(await readAllEvents(app, userId, record.id));
}

export async function reviveOrSweep(
  app: AppDatabase,
  userId: string,
  record: RunRecord,
  deps: DurableDeps,
): Promise<RunRecord | null> {
  if (record.mission === AUTOPILOT_MISSION_ID) {
    if (record.lastEventType !== null && isTerminalEventType(record.lastEventType)) return record;
    await advanceAutopilot(app, userId, record.id, deps);
    return getRunRecord(app, userId, record.id);
  }
  const now = deps.now?.() ?? new Date();
  const yielded = await mayContinue(app, userId, record, deps, now);
  const decision = resumeDecision(
    {
      terminal: record.lastEventType !== null && isTerminalEventType(record.lastEventType),
      execution: record.execution,
      mission: record.mission,
      leaseExpiresAt: record.leaseExpiresAt,
      lastEventAt: record.lastEventAt,
      createdAt: record.createdAt,
      activeHere:
        deps.registry.has(record.id) || resuming().has(record.id) || continuing().has(record.id),
      resumes: 0,
      yielded,
    },
    now,
  );
  if (decision === "resume" || decision === "continue") {
    resuming().add(record.id);
    try {
      await resumeRun(app, userId, record, deps, decision);
    } catch (error: unknown) {
      console.error("resume failed", record.id, error);
    } finally {
      resuming().delete(record.id);
    }
    return getRunRecord(app, userId, record.id);
  }
  if (decision === "sweep" && (await sweepIfStale(app, userId, record, now))) {
    deps.registry.abort(record.id, "worker lost");
    return getRunRecord(app, userId, record.id);
  }
  return record;
}
