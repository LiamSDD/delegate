import type { AwaitStudioShipApproval, FindInstallation } from "@delegate/runtime/server";
import {
  STUDIO_SHIP_MISSION_ID,
  type STUDIO_MISSION_ID,
  type StudioInput,
  type StudioMissionDeps,
  type StudioShipInput,
} from "@delegate/studio";

import type { AppDatabase } from "../db";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import type { MissionRunner } from "../mission-runner";
import type { RunRegistry } from "../run-registry";
import { createRunRecord, type Execution, type RunContext } from "../runs";
import type { GuestSession } from "../session";
import { autoDeployAfterRun } from "./hosting";
import { studioError, type StudioSession } from "./http";

export type StudioRunRequest =
  | { missionId: typeof STUDIO_MISSION_ID; input: StudioInput }
  | {
      missionId: typeof STUDIO_SHIP_MISSION_ID;
      input: StudioShipInput;
      awaitShipApproval?: AwaitStudioShipApproval;
    };

export interface StudioRunDeps {
  registry: RunRegistry;
  runner: () => { execution: Execution; run: MissionRunner };
  schedule: (task: () => Promise<void>) => void;
  shipInstallations?: (workspaceId: string, userId: string) => FindInstallation;
  studio?: (app: AppDatabase, ctx: RunContext) => Promise<StudioMissionDeps | undefined>;
}

export interface StudioRunParent {
  runId: string;
  nodeId: string;
}

export interface StudioRunRecord {
  ctx: RunContext;
  request: StudioRunRequest;
  input: Record<string, unknown>;
}

export type StudioRunCreated =
  { ok: true; run: StudioRunRecord } | { ok: false; reason: "runner_not_live" };

export async function createStudioRun(
  app: AppDatabase,
  session: GuestSession,
  request: StudioRunRequest,
  deps: Pick<StudioRunDeps, "runner">,
  options: { runId?: string; parent?: StudioRunParent } = {},
): Promise<StudioRunCreated> {
  const runner = deps.runner();
  if (runner.execution !== "live") return { ok: false, reason: "runner_not_live" };
  const input: Record<string, unknown> = { ...request.input };
  const { runId } = await createRunRecord(app, session, {
    missionId: request.missionId,
    input,
    execution: runner.execution,
    ...(options.runId === undefined ? {} : { runId: options.runId }),
    ...(options.parent === undefined
      ? {}
      : {
          parentRunId: options.parent.runId,
          autopilot: { parentRunId: options.parent.runId, nodeId: options.parent.nodeId },
        }),
  });
  return {
    ok: true,
    run: {
      ctx: { runId, workspaceId: session.workspaceId, userId: session.userId },
      request,
      input,
    },
  };
}

export async function scheduleStudioRun(
  app: AppDatabase,
  run: StudioRunRecord,
  deps: StudioRunDeps,
  options: { onSettled?: () => Promise<void> } = {},
): Promise<void> {
  const { ctx, request, input } = run;
  const missionDeps = deps.studio === undefined ? undefined : await deps.studio(app, ctx);
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  const onSettled =
    request.missionId === STUDIO_SHIP_MISSION_ID
      ? options.onSettled
      : async () => {
          await options.onSettled?.();
          await autoDeployAfterRun(app, session, "kit", input);
        };
  deps.schedule(() =>
    executeRun({
      app,
      ctx,
      missionId: request.missionId,
      input,
      runner: deps.runner().run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(app, ctx),
      ...(missionDeps === undefined ? {} : { studio: missionDeps }),
      ...(onSettled === undefined ? {} : { onSettled }),
      ...(request.missionId === STUDIO_SHIP_MISSION_ID
        ? {
            ...(request.awaitShipApproval === undefined
              ? {}
              : { awaitStudioShipApproval: request.awaitShipApproval }),
            ...(deps.shipInstallations === undefined
              ? {}
              : { findInstallation: deps.shipInstallations(ctx.workspaceId, ctx.userId) }),
          }
        : {}),
    }),
  );
}

export function studioRunnerUnavailable(headers: Record<string, string> = {}): Response {
  return studioError(
    503,
    "not_available",
    "Studio needs the live runtime: the simulated dev runner has no Studio script.",
    { headers },
  );
}

export type StudioRunStart = { ok: true; runId: string } | { ok: false; response: Response };

export async function startStudioRun(
  studio: StudioSession,
  request: StudioRunRequest,
  deps: StudioRunDeps,
  options: { runId?: string } = {},
): Promise<StudioRunStart> {
  const created = await createStudioRun(studio.app, studio.session, request, deps, options);
  if (!created.ok) return { ok: false, response: studioRunnerUnavailable(studio.headers) };
  await scheduleStudioRun(studio.app, created.run, deps);
  return { ok: true, runId: created.run.ctx.runId };
}
