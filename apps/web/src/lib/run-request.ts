import { GOAL_MAX_CHARS } from "@delegate/runtime";
import { STUDIO_LIMITS } from "@delegate/studio";

import type { AnyDetectedMission, BuildDetection, DetectedMission } from "./detect-mission";
import { createStudioClient, type StudioFetcher } from "./studio/api-client";
import type { StartRunRequest } from "./runs/start-run";

export type CompanyMission = "automation-audit" | "company-xray";

export interface RunChoice {
  companyMission: CompanyMission;
  autopilot?: boolean;
  department?: string;
  rawInput?: string;
}

function goalRequest(goal: string, autopilot: boolean): StartRunRequest {
  return {
    missionId: autopilot ? "autopilot" : "custom-goal",
    input: { goal: goal.slice(0, GOAL_MAX_CHARS) },
  };
}

export function runRequestFor(detected: DetectedMission, choice: RunChoice): StartRunRequest {
  switch (detected.kind) {
    case "company": {
      const department = choice.department?.trim() ?? "";
      return {
        missionId: choice.companyMission,
        input:
          choice.companyMission === "automation-audit" && department !== ""
            ? { url: detected.url, department }
            : { url: detected.url },
      };
    }
    case "repo":
      return {
        missionId: "repo-xray",
        input: { url: choice.rawInput?.trim() ?? detected.url },
      };
    case "goal":
      return goalRequest(detected.target, choice.autopilot === true);
  }
}

export type StudioBuildResult =
  | { ok: true; projectId: string; runId: string }
  | { ok: false; code: string; message: string; retryAfterSeconds: number | null };

export async function startStudioBuild(
  detected: BuildDetection,
  fetcher?: StudioFetcher,
): Promise<StudioBuildResult> {
  const result = await createStudioClient(fetcher).createProject({
    brief: detected.target.slice(0, STUDIO_LIMITS.briefChars),
  });
  if (result.ok) return { ok: true, projectId: result.data.projectId, runId: result.data.runId };
  return {
    ok: false,
    code: result.error.code,
    message: result.error.message,
    retryAfterSeconds: result.error.retryAfterSeconds,
  };
}

export function runLabelFor(detected: AnyDetectedMission | null, choice: RunChoice): string {
  if (detected?.kind === "build") return "Build";
  if (detected?.kind === "repo") return "Run Repo X-ray";
  if (detected?.kind !== "company") return choice.autopilot === true ? "Run Autopilot" : "Run goal";
  return choice.companyMission === "automation-audit" ? "Run audit" : "Run X-ray";
}
