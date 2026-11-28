import { readFileSync } from "node:fs";
import path from "node:path";

import modelsConfig from "@config/models.json";
import {
  type KnowledgeStore,
  parsePromptFile,
  type Playbook,
  PlaybookSchema,
  type PlaybookStore,
  type PromptFile,
  resumeMission as runtimeResumeMission,
  type ResumeMissionOptions,
  type ResumeMissionResult,
  runMission as runtimeRunMission,
  type RunMissionOptions,
  type RunMissionResult,
  RUNTIME_PROMPT_FILES,
  type RuntimePrompts,
} from "@delegate/runtime/server";

import { isOwnerModeEnabled } from "@/flags";

import { assistantStores } from "./assistants";
import { resolveRepoRoot } from "./db";
import type { MissionRunner } from "./mission-runner";
import { adaptRuntimeEmit } from "./runtime-emit";

function readPrompt(root: string, fileName: string): PromptFile {
  return parsePromptFile(
    fileName,
    readFileSync(path.join(root, "packages", "runtime", "prompts", fileName), "utf8"),
  );
}

export function loadRepoPrompts(): RuntimePrompts {
  const root = resolveRepoRoot();
  const entries = Object.entries(RUNTIME_PROMPT_FILES) as [keyof RuntimePrompts, string][];
  return Object.fromEntries(
    entries.map(([key, file]) => [key, readPrompt(root, file)]),
  ) as RuntimePrompts;
}

export function readShippedPlaybook(key: string, root = resolveRepoRoot()): Playbook | null {
  try {
    const file = path.join(
      root,
      "packages",
      "runtime",
      "playbooks",
      `${key.replace(":", ".")}.house.json`,
    );
    const parsed = PlaybookSchema.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
    return parsed.success && parsed.data.key === key ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface RuntimeRunnerOptions {
  env: Record<string, string | undefined>;
  playbooks?: (scope: { workspaceId: string; userId: string }) => PlaybookStore;
  knowledge?: (scope: { workspaceId: string; userId: string }) => KnowledgeStore;
  runMission?: (options: RunMissionOptions) => Promise<RunMissionResult>;
  resumeMission?: (options: ResumeMissionOptions) => Promise<ResumeMissionResult>;
  loadPrompts?: () => RuntimePrompts;
}

export function createRuntimeRunner(options: RuntimeRunnerOptions): MissionRunner {
  const runMission = options.runMission ?? runtimeRunMission;
  const resumeMission = options.resumeMission ?? runtimeResumeMission;
  const loadPrompts = options.loadPrompts ?? loadRepoPrompts;
  const audience: "owner" | "public-demo" = isOwnerModeEnabled(options.env)
    ? "owner"
    : "public-demo";
  let prompts: RuntimePrompts | undefined;
  return async ({
    runId,
    missionId,
    input,
    emit,
    signal,
    awaitPlanApproval,
    awaitShipApproval,
    findInstallation,
    planApprover,
    resumeFrom,
    connections,
    scope,
    studio,
    awaitStudioShipApproval,
    studioCode,
    studioPublic,
  }) => {
    prompts ??= loadPrompts();
    const learning =
      scope === undefined || options.playbooks === undefined
        ? {}
        : {
            workspaceId: scope.workspaceId,
            playbooks: options.playbooks(scope),
            shippedHouse: (key: string) => readShippedPlaybook(key),
          };
    const shared = {
      runId,
      context: { audience, classification: "public" as const },
      env: options.env,
      emit: adaptRuntimeEmit(runId, emit),
      signal,
      modelsConfig,
      latency: "interactive" as const,
      prompts,
      awaitPlanApproval,
      ...(awaitShipApproval === undefined ? {} : { awaitShipApproval }),
      ...(findInstallation === undefined ? {} : { findInstallation }),
      planApprover,
      ...assistantStores(),
      ...(scope === undefined || options.knowledge === undefined
        ? {}
        : { knowledge: options.knowledge(scope) }),
      ...(connections === undefined ? {} : { connections }),
      ...(studio === undefined ? {} : { studio }),
      ...(awaitStudioShipApproval === undefined ? {} : { awaitStudioShipApproval }),
      ...(studioCode === undefined ? {} : { studioCode }),
      ...(studioPublic === undefined ? {} : { studioPublic }),
      ...learning,
    };
    if (resumeFrom !== undefined) {
      const result = await resumeMission({ ...shared, events: resumeFrom });
      return {
        status:
          result.status === "completed" || result.status === "yielded" ? result.status : "failed",
      };
    }
    return runMission({ ...shared, missionId, input });
  };
}
