import {
  buildBatchPolicies,
  customAgentPolicy,
  defaultPolicy,
  ownerDefaultPolicy,
  shipConnectedPolicy,
  shipDemoPolicy,
  shipOwnerPolicy,
  studioBuildPolicies,
  studioCodePolicies,
  studioCodeShipPolicies,
  studioEmbedPolicies,
  studioPublicPolicies,
  studioShipPolicies,
  type Policy,
  withByokSpendCap,
} from "@delegate/policy";

import { type Audience, type RunContext } from "./agent/context";
import { hasByokEntries } from "./byok";
import { byokRunBudget, anyByokEntryUnpriced } from "./byok-provider";
import { type PlannedRunOptions } from "./agent/mission-runner";
import { type ExistingArtifact } from "./durable/checkpoints";
import { type RunEvent } from "./events";
import { createGitHubAppClient, readGitHubAppConfig, type GitHubAppClient } from "./github/app";
import { missionEmbeddings } from "./knowledge/mission-embeddings";
import { type KnowledgeStore } from "./knowledge/types";
import { MISSIONS, type MissionId } from "./missions";
import { runAutomationAudit } from "./missions/automation-audit/run";
import { runBuildAgent } from "./missions/build-agent/run";
import { runBuildBatch } from "./missions/build-batch/run";
import { type AssistantStore } from "./missions/build-agent/schema";
import { runCompanyXray } from "./missions/company-xray/run";
import { agentPolicySpec } from "./missions/custom-agent/input";
import { runCustomAgent } from "./missions/custom-agent/run";
import { runCustomGoal } from "./missions/custom-goal/run";
import { runRepoXray } from "./missions/repo-xray/run";
import { runShipAPr } from "./missions/ship-a-pr/run";
import { runStudioShip } from "./missions/studio-ship/run";
import { runStudio } from "./missions/studio/run";
import { runStudioCode } from "./missions/studio-code/run";
import { runStudioCodeShip } from "./missions/studio-code-ship/run";
import { runStudioPublic } from "./missions/studio-public/run";
import { runStudioEmbed } from "./missions/studio-embed/run";
import { type ModelsConfig } from "./models";
import { createSandboxProvider } from "./sandbox";
import { SandboxUnavailableError, type SandboxProvider } from "./sandbox/types";
import type { RunMissionOptions, RuntimePrompts } from "./server";
import { type Fetcher } from "./tools/fetch";

export const BUILD_AGENT_FETCH_PAGES = 340;
export const RESEARCH_FETCH_PAGES = 100;
export const CUSTOM_AGENT_FETCH_PAGES = 20;

const NO_TOOLS_AGENT = {
  name: "Unreadable agent",
  slug: "invalid",
  tools: [],
  approvals: { sideEffects: "deny" as const },
};

export interface MissionExecution {
  options: RunMissionOptions;
  ctx: RunContext;
  input: unknown;
  audience: Audience;
  config: ModelsConfig;
  fetcher: Fetcher;
  prompts: RuntimePrompts;
  run: Omit<PlannedRunOptions, "plannerPrompt">;
  notes: string[];
  stores: { knowledge: KnowledgeStore; assistants: AssistantStore };
  existingArtifacts?: readonly ExistingArtifact[];
  priorEvents?: readonly RunEvent[];
}

export type MissionStatus = "completed" | "failed" | "yielded";

export type MissionExecutionResult =
  { status: MissionStatus } | { invalid: { code: string; message: string } };

export interface MissionRuntime {
  restorable: boolean;
  fetchPages: number;
  fixedCapabilities?: boolean;
  policies(audience: Audience, connected: boolean, input?: unknown): Policy[];
  connected?(options: RunMissionOptions): boolean;
  execute(execution: MissionExecution): Promise<MissionExecutionResult>;
}

function researchPolicies(audience: Audience): Policy[] {
  return [audience === "public-demo" ? defaultPolicy : ownerDefaultPolicy];
}

function shipPolicies(audience: Audience, connected: boolean): Policy[] {
  return [
    audience === "owner" ? shipOwnerPolicy : connected ? shipConnectedPolicy : shipDemoPolicy,
  ];
}

export function githubAppFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
): GitHubAppClient | null {
  const config = readGitHubAppConfig(env);
  return config === null
    ? null
    : createGitHubAppClient({ config, ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }) });
}

function githubFor(options: RunMissionOptions, audience: Audience): GitHubAppClient | null {
  if (options.github !== undefined) return options.github;
  return audience === "owner" || options.findInstallation !== undefined
    ? githubAppFromEnv(options.env, options.fetchImpl)
    : null;
}

function existing(execution: MissionExecution): {
  existingArtifacts?: readonly ExistingArtifact[];
} {
  return execution.existingArtifacts === undefined
    ? {}
    : { existingArtifacts: execution.existingArtifacts };
}

function deadline(options: RunMissionOptions): { hardDeadlineMs?: number } {
  return options.hardDeadlineMs === undefined ? {} : { hardDeadlineMs: options.hardDeadlineMs };
}

const done = (status: MissionStatus): MissionExecutionResult => ({ status });

export const MISSION_RUNTIMES: Record<MissionId, MissionRuntime> = {
  "company-xray": {
    restorable: false,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: researchPolicies,
    async execute({ ctx, input, fetcher, prompts, run }) {
      const parsed = MISSIONS["company-xray"].inputSchema.parse(input);
      return done(await runCompanyXray({ ctx, input: parsed, fetcher, prompts, run }));
    },
  },
  "automation-audit": {
    restorable: false,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: researchPolicies,
    async execute({ ctx, input, fetcher, prompts, run }) {
      const parsed = MISSIONS["automation-audit"].inputSchema.parse(input);
      return done(await runAutomationAudit({ ctx, input: parsed, fetcher, prompts, run }));
    },
  },
  "build-agent": {
    restorable: true,
    fetchPages: BUILD_AGENT_FETCH_PAGES,
    policies: researchPolicies,
    async execute(execution) {
      const { options, ctx, config, audience, fetcher, prompts, run, notes, stores } = execution;
      const input = MISSIONS["build-agent"].inputSchema.parse(execution.input);
      const embeddings = missionEmbeddings(options, config, audience);
      return done(
        await runBuildAgent({
          ctx,
          input,
          fetcher,
          prompts,
          knowledge: stores.knowledge,
          assistants: stores.assistants,
          embeddings,
          memoryNotes: notes,
          attachAssistant: options.customAgent?.attachAssistant,
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "ship-a-pr": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: shipPolicies,
    async execute(execution) {
      const { options, ctx, audience, prompts, run } = execution;
      const input = MISSIONS["ship-a-pr"].inputSchema.parse(execution.input);
      let sandboxes: SandboxProvider;
      let github: GitHubAppClient | null;
      try {
        sandboxes = options.sandboxes ?? createSandboxProvider(options.env);
        github = githubFor(options, audience);
      } catch (error) {
        return {
          invalid: {
            code:
              error instanceof SandboxUnavailableError ? "sandbox_unavailable" : "misconfigured",
            message:
              error instanceof Error ? error.message.slice(0, 300) : "Ship-a-PR is misconfigured",
          },
        };
      }
      return done(
        await runShipAPr({
          ctx,
          input,
          prompts: { planner: prompts.planner, engineer: prompts.engineer },
          sandboxes,
          github,
          ...(options.findInstallation === undefined
            ? {}
            : { findInstallation: options.findInstallation }),
          ...(options.cloneUrl === undefined ? {} : { cloneUrl: options.cloneUrl }),
          ...(options.awaitShipApproval === undefined
            ? {}
            : { awaitShipApproval: options.awaitShipApproval }),
          ...(options.shipLimits === undefined ? {} : { limits: options.shipLimits }),
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "custom-goal": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: researchPolicies,
    async execute(execution) {
      const { options, ctx, fetcher, prompts, run } = execution;
      const input = MISSIONS["custom-goal"].inputSchema.parse(execution.input);
      return done(
        await runCustomGoal({
          ctx,
          input,
          fetcher,
          prompts,
          ...deadline(options),
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "custom-agent": {
    restorable: false,
    fetchPages: CUSTOM_AGENT_FETCH_PAGES,
    fixedCapabilities: true,
    policies(audience, _connected, input) {
      const base = researchPolicies(audience);
      const parsed = MISSIONS["custom-agent"].inputSchema.safeParse(input);
      return parsed.success
        ? base.map((policy) => customAgentPolicy(agentPolicySpec(parsed.data), policy))
        : base.map((policy) => customAgentPolicy(NO_TOOLS_AGENT, policy));
    },
    execute: runCustomAgent,
  },
  "repo-xray": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: researchPolicies,
    async execute(execution) {
      const { options, ctx, fetcher, prompts, run } = execution;
      const input = MISSIONS["repo-xray"].inputSchema.parse(options.input);
      return done(
        await runRepoXray({
          ctx,
          input,
          fetcher,
          prompts,
          ...deadline(options),
          ...existing(execution),
          run,
        }),
      );
    },
  },
  studio: {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience) => studioBuildPolicies(audience),
    async execute(execution) {
      const { options, ctx, prompts, run } = execution;
      const input = MISSIONS.studio.inputSchema.parse(execution.input);
      return done(
        await runStudio({
          ctx,
          input,
          studio: options.studio,
          prompts,
          ...deadline(options),
          ...existing(execution),
          ...(execution.priorEvents === undefined ? {} : { priorEvents: execution.priorEvents }),
          run,
        }),
      );
    },
  },
  "studio-ship": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience, connected) => studioShipPolicies(audience, connected),
    connected: (options) => options.studio?.connectedGithubLogin !== undefined,
    async execute(execution) {
      const { options, ctx, audience, run } = execution;
      const input = MISSIONS["studio-ship"].inputSchema.parse(execution.input);
      return done(
        await runStudioShip({
          ctx,
          input,
          studio: options.studio,
          github: githubFor(options, audience),
          ...(options.findInstallation === undefined
            ? {}
            : { findInstallation: options.findInstallation }),
          ...(options.awaitStudioShipApproval === undefined
            ? {}
            : { awaitShipApproval: options.awaitStudioShipApproval }),
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "studio-code": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience) => studioCodePolicies(audience),
    async execute(execution) {
      const { options, ctx, audience, run, prompts } = execution;
      const input = MISSIONS["studio-code"].inputSchema.parse(execution.input);
      return done(
        await runStudioCode({
          ctx,
          input,
          deps: options.studioCode,
          prompts: {
            planner: prompts.codePlanner,
            writer: prompts.codeWriter,
            frameworks: prompts.codeFrameworks,
          },
          audience: hasByokEntries(options.byok) ? "byok" : audience,
          ...existing(execution),
          ...(execution.priorEvents === undefined ? {} : { priorEvents: execution.priorEvents }),
          run,
        }),
      );
    },
  },
  "studio-code-ship": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience, connected) => studioCodeShipPolicies(audience, connected),
    connected: (options) => options.studioCode?.connectedGithubLogin !== undefined,
    async execute(execution) {
      const { options, ctx, audience, run } = execution;
      const input = MISSIONS["studio-code-ship"].inputSchema.parse(execution.input);
      return done(
        await runStudioCodeShip({
          ctx,
          input,
          deps: options.studioCode,
          github: githubFor(options, audience),
          ...(options.findInstallation === undefined
            ? {}
            : { findInstallation: options.findInstallation }),
          ...(options.codeShipApprovals === undefined
            ? {}
            : { approvals: options.codeShipApprovals }),
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "studio-public": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience) => studioPublicPolicies(audience),
    async execute(execution) {
      const { options, ctx, run } = execution;
      const input = MISSIONS["studio-public"].inputSchema.parse(execution.input);
      return done(
        await runStudioPublic({
          ctx,
          input,
          deps: options.studioPublic,
          ...existing(execution),
          run,
        }),
      );
    },
  },
  "studio-embed": {
    restorable: true,
    fetchPages: RESEARCH_FETCH_PAGES,
    policies: (audience) => studioEmbedPolicies(audience),
    async execute(execution) {
      const { options, ctx, run } = execution;
      const input = MISSIONS["studio-embed"].inputSchema.parse(execution.input);
      const result = await runStudioEmbed({
        ctx,
        input,
        deps: options.studioEmbed,
        ...existing(execution),
        ...(execution.priorEvents === undefined ? {} : { priorEvents: execution.priorEvents }),
        run,
      });
      return done(result.outcome);
    },
  },
  "build-batch": {
    restorable: true,
    fetchPages: 0,
    policies: (audience) => buildBatchPolicies(audience),
    async execute(execution) {
      const { options, ctx, prompts, run } = execution;
      const input = MISSIONS["build-batch"].inputSchema.parse(execution.input);
      return done(
        await runBuildBatch({
          ctx,
          input,
          deps: options.buildBatch,
          plannerPrompt: prompts.planner,
          ...(execution.priorEvents === undefined ? {} : { priorEvents: execution.priorEvents }),
          run,
        }),
      );
    },
  },
};

export function missionPolicies(
  missionId: MissionId,
  audience: Audience,
  options: RunMissionOptions,
): Policy[] {
  const runtime = MISSION_RUNTIMES[missionId];
  const connected = runtime.connected?.(options) ?? options.findInstallation !== undefined;
  const policies = runtime.policies(audience, connected, options.input);
  if (!hasByokEntries(options.byok)) return policies;
  const budget = byokRunBudget(options.byok.caps, anyByokEntryUnpriced(options.byok));
  return withByokSpendCap(policies, budget.maxMicroUsd);
}

export function missionRuntime(missionId: string): MissionRuntime | undefined {
  return Object.hasOwn(MISSION_RUNTIMES, missionId)
    ? (MISSION_RUNTIMES as Partial<Record<string, MissionRuntime>>)[missionId]
    : undefined;
}
