import { type StudioCodeMissionDeps, type StudioCodeInput } from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type RunEvent } from "../../events";

export const STUDIO_CODE_NOT_AVAILABLE = {
  code: "studio_code_not_available",
  message: "The Studio code tier is not available yet on this deployment.",
} as const;

export interface StudioCodeRunDependencies {
  ctx: RunContext;
  input: StudioCodeInput;
  deps: StudioCodeMissionDeps | undefined;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export async function runStudioCode(
  deps: StudioCodeRunDependencies,
): Promise<"completed" | "failed" | "yielded"> {
  await deps.ctx.emitter.emit({
    runId: deps.ctx.runId,
    type: "run.failed",
    payload: { error: { ...STUDIO_CODE_NOT_AVAILABLE } },
  });
  return "failed";
}
