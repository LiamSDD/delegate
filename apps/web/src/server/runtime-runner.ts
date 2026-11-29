import { readFileSync } from "node:fs";
import path from "node:path";

import modelsConfig from "@config/models.json";
import { type AgentModelChoice, AgentModelChoiceSchema } from "@delegate/runtime";
import {
  type AssistantStore,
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
  byokSecretValues,
  hasByokEntries,
  type RunByok,
  type RunEventDraft,
  type HealthSnapshot,
} from "@delegate/runtime/server";

import { z } from "zod";

import { isByokEnabled, isOwnerModeEnabled, type ModelsFeature } from "@/flags";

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
  assistants?: (scope: { workspaceId: string; userId: string }) => AssistantStore;
  runMission?: (options: RunMissionOptions) => Promise<RunMissionResult>;
  resumeMission?: (options: ResumeMissionOptions) => Promise<ResumeMissionResult>;
  loadPrompts?: () => RuntimePrompts;
  byok?: (
    scope: {
      workspaceId: string;
      userId: string;
    },
    assigned?: AgentModelChoice,
  ) => Promise<RunByok | { unavailable: string } | null>;
  fetchImpl?: typeof fetch;
  flags?: Readonly<Record<ModelsFeature, boolean>>;
  health?: () => Promise<HealthSnapshot | undefined>;
  settleSpend?: (
    scope: { workspaceId: string; userId: string },
    spend: { runId: string; microUsd: number; tokens: number },
  ) => Promise<unknown>;
}

export const MONTH_LIMIT_REACHED_MESSAGE =
  "This month's spend limit for your own models is reached. Raise it in Settings → Models or switch to the free models.";

function byokSecrets(byok: RunByok | null): string[] {
  return byok === null ? [] : byokSecretValues(byok);
}

function seededThrough(events: readonly { type: string; payload?: unknown }[]): number {
  const created = events.find((event) => event.type === "run.created");
  const fork = (created?.payload as { forkedFrom?: { seededThrough?: unknown } } | undefined)
    ?.forkedFrom;
  return typeof fork?.seededThrough === "number" ? fork.seededThrough : 0;
}

function usageTotals(events: readonly { type: string; payload?: unknown; seq?: number }[]) {
  const boundary = seededThrough(events);
  let microUsd = 0;
  let tokens = 0;
  for (const event of events) {
    if (event.type !== "usage.updated") continue;
    if (event.seq !== undefined && event.seq <= boundary) continue;
    const usage = event.payload as {
      costMicroUsd?: unknown;
      inputTokens?: unknown;
      outputTokens?: unknown;
      ownKey?: unknown;
    };
    if (usage.ownKey !== true) continue;
    if (typeof usage.costMicroUsd === "number") microUsd += usage.costMicroUsd;
    if (typeof usage.inputTokens === "number") tokens += usage.inputTokens;
    if (typeof usage.outputTokens === "number") tokens += usage.outputTokens;
  }
  return { microUsd, tokens };
}

const AssignedModelInput = z.object({
  spec: z.object({ model: AgentModelChoiceSchema.optional() }),
});

export function assignedModel(missionId: string, input: unknown): AgentModelChoice | undefined {
  if (missionId !== "custom-agent") return undefined;
  const parsed = AssignedModelInput.safeParse(input);
  return parsed.success ? parsed.data.spec.model : undefined;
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
    codeShipApprovals,
    studioPublic,
    studioEmbed,
    customAgent,
    buildBatch,
  }) => {
    prompts ??= loadPrompts();
    const assigned = assignedModel(missionId, input);
    const loaded =
      scope !== undefined && options.byok !== undefined && isByokEnabled(options.env, options.flags)
        ? await options.byok(scope, assigned)
        : null;
    if (loaded !== null && "unavailable" in loaded) {
      await emit({
        type: "run.failed",
        payload: { error: { code: "model_unavailable", message: loaded.unavailable } },
      });
      return { status: "failed" };
    }
    const byok = loaded;
    if (byok !== null && hasByokEntries(byok) && byok.caps.monthRemainingMicroUsd <= 0) {
      await emit({
        type: "run.failed",
        payload: { error: { code: "spend_limit_reached", message: MONTH_LIMIT_REACHED_MESSAGE } },
      });
      return { status: "failed" };
    }
    const health =
      options.health === undefined ? undefined : await options.health().catch(() => undefined);
    const seen: { type: string; payload?: unknown; seq?: number }[] = [...(resumeFrom ?? [])];
    const adapted = adaptRuntimeEmit(runId, emit, byokSecrets(byok));
    const record = (draft: RunEventDraft) => {
      seen.push(draft);
      return adapted(draft);
    };
    const extra = { microUsd: 0, tokens: 0 };
    const settle = async () => {
      if (byok === null || scope === undefined || options.settleSpend === undefined) return;
      const logged = usageTotals(seen);
      const totals = {
        microUsd: logged.microUsd + extra.microUsd,
        tokens: logged.tokens + extra.tokens,
      };
      if (totals.microUsd <= 0 && totals.tokens <= 0) return;
      await options.settleSpend(scope, { runId, ...totals });
    };
    const learning =
      scope === undefined || options.playbooks === undefined
        ? {}
        : {
            workspaceId: scope.workspaceId,
            playbooks: options.playbooks(scope),
            shippedHouse: (key: string) => readShippedPlaybook(key),
          };
    const shared = {
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      runId,
      context: { audience, classification: "public" as const },
      env: options.env,
      emit: record,
      ...(byok === null
        ? {}
        : {
            byok,
            onOwnKeyUsage: (spend: { microUsd: number; tokens: number }) => {
              extra.microUsd += spend.microUsd;
              extra.tokens += spend.tokens;
            },
          }),
      signal,
      modelsConfig,
      ...(health === undefined ? {} : { health }),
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
      ...(scope === undefined || options.assistants === undefined
        ? {}
        : { assistants: options.assistants(scope) }),
      ...(connections === undefined ? {} : { connections }),
      ...(studio === undefined ? {} : { studio }),
      ...(awaitStudioShipApproval === undefined ? {} : { awaitStudioShipApproval }),
      ...(studioCode === undefined ? {} : { studioCode }),
      ...(codeShipApprovals === undefined ? {} : { codeShipApprovals }),
      ...(studioPublic === undefined ? {} : { studioPublic }),
      ...(studioEmbed === undefined ? {} : { studioEmbed }),
      ...(customAgent === undefined ? {} : { customAgent }),
      ...(buildBatch === undefined ? {} : { buildBatch }),
      ...learning,
    };
    try {
      if (resumeFrom !== undefined) {
        const result = await resumeMission({ ...shared, events: resumeFrom });
        return {
          status:
            result.status === "completed" || result.status === "yielded" ? result.status : "failed",
        };
      }
      return await runMission({ ...shared, missionId, input });
    } finally {
      await settle();
    }
  };
}
