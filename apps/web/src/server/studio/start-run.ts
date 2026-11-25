import type { AwaitStudioShipApproval } from "@delegate/runtime/server";
import {
  STUDIO_COPY,
  STUDIO_SHIP_MISSION_ID,
  type STUDIO_MISSION_ID,
  type StudioInput,
  type StudioShipInput,
} from "@delegate/studio";

import { type ApiDeps, retryAfterSeconds } from "../api";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import { createRunRecord } from "../runs";
import { studioError, type StudioSession } from "./http";

export type StudioRunRequest =
  | { missionId: typeof STUDIO_MISSION_ID; input: StudioInput }
  | {
      missionId: typeof STUDIO_SHIP_MISSION_ID;
      input: StudioShipInput;
      awaitShipApproval?: AwaitStudioShipApproval;
    };

export type StudioRunStart = { ok: true; runId: string } | { ok: false; response: Response };

export async function startStudioRun(
  studio: StudioSession,
  request: StudioRunRequest,
  deps: ApiDeps,
  options: { runId?: string } = {},
): Promise<StudioRunStart> {
  const { app, session, headers } = studio;
  const runner = deps.runner();
  if (runner.execution !== "live")
    return {
      ok: false,
      response: studioError(
        503,
        "not_available",
        "Studio needs the live runtime: the simulated dev runner has no Studio script.",
        { headers },
      ),
    };
  const quota = deps.guestLimiter.take(session.userId);
  if (!quota.ok)
    return {
      ok: false,
      response: studioError(429, "rate_limited", STUDIO_COPY.modelCapacity, {
        headers: { "Retry-After": retryAfterSeconds(quota.retryAfterMs), ...headers },
      }),
    };
  const input: Record<string, unknown> = { ...request.input };
  const { runId } = await createRunRecord(app, session, {
    missionId: request.missionId,
    input,
    execution: runner.execution,
    ...(options.runId === undefined ? {} : { runId: options.runId }),
  });
  const ctx = { runId, workspaceId: session.workspaceId, userId: session.userId };
  const missionDeps = deps.studio === undefined ? undefined : await deps.studio(app, ctx);
  deps.schedule(() =>
    executeRun({
      app,
      ctx,
      missionId: request.missionId,
      input,
      runner: runner.run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(app, ctx),
      ...(missionDeps === undefined ? {} : { studio: missionDeps }),
      ...(request.missionId === STUDIO_SHIP_MISSION_ID
        ? {
            ...(request.awaitShipApproval === undefined
              ? {}
              : { awaitStudioShipApproval: request.awaitShipApproval }),
            ...(deps.shipInstallations === undefined
              ? {}
              : { findInstallation: deps.shipInstallations(session.workspaceId, session.userId) }),
          }
        : {}),
    }),
  );
  return { ok: true, runId };
}
