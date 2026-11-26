import { type StudioCodeMissionDeps, type StudioCodeShipInput } from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type RunEvent } from "../../events";

export const STUDIO_CODE_SHIP_NOT_AVAILABLE = {
  code: "studio_code_ship_not_available",
  message: "Going live with a code project is not available yet on this deployment.",
} as const;

export interface StudioCodeShipRunDependencies {
  ctx: RunContext;
  input: StudioCodeShipInput;
  deps: StudioCodeMissionDeps | undefined;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export async function runStudioCodeShip(
  deps: StudioCodeShipRunDependencies,
): Promise<"completed" | "failed" | "yielded"> {
  await deps.ctx.emitter.emit({
    runId: deps.ctx.runId,
    type: "run.failed",
    payload: { error: { ...STUDIO_CODE_SHIP_NOT_AVAILABLE } },
  });
  return "failed";
}
