import {
  type StudioMissionDeps,
  type StudioShipDecidedPayload,
  type StudioShipInput,
  type StudioShipRequestedPayload,
} from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type GitHubAppClient } from "../../github/app";
import { type FindInstallation } from "../ship-a-pr/run";
import { STUDIO_NOT_AVAILABLE } from "../studio/run";

export type AwaitStudioShipApproval = (
  request: StudioShipRequestedPayload,
) => Promise<Pick<StudioShipDecidedPayload, "decision" | "decidedBy" | "specHash" | "reason">>;

export interface StudioShipRunDependencies {
  ctx: RunContext;
  input: StudioShipInput;
  studio: StudioMissionDeps | undefined;
  github: GitHubAppClient | null;
  findInstallation?: FindInstallation;
  awaitShipApproval?: AwaitStudioShipApproval;
  existingArtifacts?: readonly ExistingArtifact[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export async function runStudioShip(
  deps: StudioShipRunDependencies,
): Promise<"completed" | "failed"> {
  await deps.ctx.emitter.emit({
    runId: deps.ctx.runId,
    type: "run.failed",
    payload: { error: { ...STUDIO_NOT_AVAILABLE } },
  });
  return "failed";
}
