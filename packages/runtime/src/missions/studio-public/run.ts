import { type StudioPublicMissionDeps, type StudioPublicInput } from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type RunEvent } from "../../events";

export const STUDIO_PUBLIC_NOT_AVAILABLE = {
  code: "studio_public_not_available",
  message: "Public links for guests are not available yet on this deployment.",
} as const;

export interface StudioPublicRunDependencies {
  ctx: RunContext;
  input: StudioPublicInput;
  deps: StudioPublicMissionDeps | undefined;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export async function runStudioPublic(
  deps: StudioPublicRunDependencies,
): Promise<"completed" | "failed" | "yielded"> {
  await deps.ctx.emitter.emit({
    runId: deps.ctx.runId,
    type: "run.failed",
    payload: { error: { ...STUDIO_PUBLIC_NOT_AVAILABLE } },
  });
  return "failed";
}
