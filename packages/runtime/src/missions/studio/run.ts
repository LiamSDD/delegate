import { type StudioInput, type StudioMissionDeps } from "@delegate/studio";

import { type RunContext } from "../../agent/context";
import { type PlannedRunOptions } from "../../agent/mission-runner";
import { type ExistingArtifact } from "../../durable/checkpoints";
import { type RunEvent } from "../../events";
import { type PromptFile } from "../../prompts";

export const STUDIO_NOT_AVAILABLE = {
  code: "studio_not_available",
  message: "Studio builds are not available yet on this deployment.",
} as const;

export interface StudioRunDependencies {
  ctx: RunContext;
  input: StudioInput;
  studio: StudioMissionDeps | undefined;
  prompts: Readonly<Record<string, PromptFile>>;
  hardDeadlineMs?: number;
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
  run?: Omit<PlannedRunOptions, "plannerPrompt">;
}

export type StudioRunStatus = "completed" | "failed" | "yielded";

export async function runStudio(deps: StudioRunDependencies): Promise<StudioRunStatus> {
  await deps.ctx.emitter.emit({
    runId: deps.ctx.runId,
    type: "run.failed",
    payload: { error: { ...STUDIO_NOT_AVAILABLE } },
  });
  return "failed";
}
