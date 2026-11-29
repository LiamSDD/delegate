import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";

import {
  defaultPolicy,
  ownerDefaultPolicy,
  type Policy,
  withByokSpendCap,
  withConnectorAccess,
} from "@delegate/policy";
import {
  type StudioCodeMissionDeps,
  type StudioMissionDeps,
  type StudioEmbedMissionDeps,
  type StudioPublicMissionDeps,
} from "@delegate/studio";

import {
  createRunContext,
  resolveQuality,
  type Audience,
  type QualityMode,
  type QualityTimeouts,
} from "./agent/context";
import { createRunEmitter } from "./agent/emitter";
import { type ResumePoint } from "./agent/mission-runner";
import { analyseForResume, type ExistingArtifact } from "./durable/checkpoints";
import { LeaseLostError, holdLease, type RunLease } from "./durable/lease";
import { type EmbeddingProvider, resolveEmbeddings } from "./knowledge/embeddings";
import { createMemoryKnowledgeStore } from "./knowledge/memory-store";
import { type KnowledgeStore, type MemoryStore } from "./knowledge/types";
import { memoryNotes, recordRunMemory } from "./knowledge/workspace-memory";
import { Budget, type RunBudgetLimits } from "./budget";
import { type Actor, type PlaybookApplied, type RunEvent, type RunEventDraft } from "./events";
import { playbookKey, type LoggedEvent } from "./learning/lessons";
import { PlaybookSchema, selectGuidance, type Playbook } from "./learning/playbook";
import { reflectRun } from "./learning/reflect";
import { recordRunLessons, type PlaybookStore } from "./learning/store";
import {
  parseModelsConfig,
  resolveBaseUrl,
  type ChainEntry,
  type Env,
  type LatencyMode,
  type ModelsConfig,
  resolveChain,
} from "./models";
import {
  MISSION_RUNTIMES,
  missionPolicies,
  missionRuntime,
  type MissionStatus,
} from "./mission-registry";
import { MISSIONS, type MissionId } from "./missions";
import { type AnswerEvent } from "./missions/build-agent/answer";
import {
  answerWithAssistant,
  type AnswerQuestionInput,
  type RateLimitHook,
} from "./missions/build-agent/chat";
import { createMemoryAssistantStore, type AssistantStore } from "./missions/build-agent/schema";
import { type BuildBatchMissionDeps } from "./missions/build-batch/run";
import { type FindInstallation, type ShipLimits } from "./missions/ship-a-pr/run";
import { type AwaitShipApproval } from "./missions/ship-a-pr/schema";
import { STUDIO_AI_PROMPT_FILES } from "./missions/studio-assistant/prompt-files";
import { STUDIO_SHIP_PROMPT_FILES } from "./missions/studio-ship/prompt-files";
import { type AwaitStudioShipApproval } from "./missions/studio-ship/run";
import { STUDIO_PROMPT_FILES } from "./missions/studio/prompt-files";
import { STUDIO_CHAT_PROMPT_FILES } from "./missions/studio-chat";
import { STUDIO_CODE_PROMPT_FILES } from "./missions/studio-code/prompt-files";
import { STUDIO_CODE_SHIP_PROMPT_FILES } from "./missions/studio-code-ship/prompt-files";
import { STUDIO_PUBLIC_PROMPT_FILES } from "./missions/studio-public/prompt-files";
import { CUSTOM_AGENT_PROMPT_FILES } from "./missions/custom-agent/prompt-files";
import { type CustomAgentMissionDeps } from "./missions/custom-agent/run";
import { type GitHubAppClient, type RepoRef } from "./github/app";
import { type SandboxProvider } from "./sandbox/types";
import { type AwaitPlanApproval } from "./plan-approval";
import { parsePromptFile, type PromptFile } from "./prompts";
import { createAnthropicProvider } from "./providers/anthropic";
import { createOpenAICompatibleProvider } from "./providers/openai-compatible";
import { type ModelProvider } from "./providers/types";
import { type HealthSnapshot } from "./health/snapshot";
import { type LearnedRouting } from "./routing/learned";
import { checkLearnedRouting, loadLearnedRouting } from "./routing/load";
import { HostPoliteness } from "./crawl/politeness";
import { createFetcher, type ResolveDns } from "./tools/fetch";
import { createPinnedFetch, RESEARCH_MAX_RESPONSE_BYTES } from "./tools/node-fetch";
import { type ToolApprovalGate } from "./tools/approvals";
import { type RegisteredTool } from "./tools/registry";
import { hasByokEntries, type RunByok } from "./byok";
import { guardByokEmit } from "./byok-redact";
import { byokRunBudget, createByokProvider, anyByokEntryUnpriced } from "./byok-provider";
import { type CredentialValues } from "./credentials/validate";

export * from "./index";
export { agentSpecHash } from "./agents/hash";
export * from "./providers/cloud-auth";
export * from "./credentials/validate";
export * from "./byok-provider";
export * from "./byok-redact";
export * from "./secret-box";
export * from "./credentials/base-url";
export {
  createRepoXrayMission,
  runRepoXray,
  snapshotArtifact,
  REPO_XRAY_LIMITS,
  type RepoXrayDependencies,
  type RepoXrayPrompts,
} from "./missions/repo-xray/run";
export { REPO_ARCHIVE_HOST, archiveUrl } from "./missions/repo-xray/archive";

export interface RunMissionOptions {
  runId: string;
  missionId: MissionId;
  input: unknown;
  context: { audience: Audience; classification: "public" };
  byok?: RunByok;
  onOwnKeyUsage?: (spend: { microUsd: number; tokens: number }) => void;
  env: Record<string, string | undefined>;
  emit: (event: RunEventDraft) => Promise<void>;
  signal?: AbortSignal;
  hardDeadlineMs?: number;
  fetchImpl?: typeof fetch;
  resolveDns?: (host: string) => Promise<string[]>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  workspaceId?: string;
  modelsConfig?: unknown;
  learnedRouting?: unknown;
  health?: HealthSnapshot;
  prompts?: Partial<RuntimePrompts>;
  latency?: LatencyMode;
  quality?: QualityMode;
  qualityTimeouts?: Partial<QualityTimeouts>;
  awaitPlanApproval?: AwaitPlanApproval;
  planApprover?: Actor;
  concurrency?: number;
  knowledge?: KnowledgeStore;
  assistants?: AssistantStore;
  memory?: MemoryStore;
  embeddings?: EmbeddingProvider | null;
  playbooks?: PlaybookStore;
  houseLearning?: boolean;
  shippedHouse?: (key: string) => Playbook | null;
  graderScore?: (events: readonly LoggedEvent[]) => number | undefined;
  awaitShipApproval?: AwaitShipApproval;
  sandboxes?: SandboxProvider;
  github?: GitHubAppClient | null;
  findInstallation?: FindInstallation;
  cloneUrl?: (repo: RepoRef) => string;
  shipLimits?: Partial<ShipLimits>;
  connections?: MissionConnections;
  studio?: StudioMissionDeps;
  awaitStudioShipApproval?: AwaitStudioShipApproval;
  studioCode?: StudioCodeMissionDeps;
  codeShipApprovals?: ToolApprovalGate;
  studioPublic?: StudioPublicMissionDeps;
  studioEmbed?: StudioEmbedMissionDeps;
  customAgent?: CustomAgentMissionDeps;
  buildBatch?: BuildBatchMissionDeps;
}

export interface MissionConnections {
  tools: readonly RegisteredTool[];
  hosts: readonly string[];
  approvals?: ToolApprovalGate;
}

export {
  BUILD_AGENT_FETCH_PAGES,
  githubAppFromEnv,
  MISSION_RUNTIMES,
  missionPolicies,
  missionRuntime,
  RESEARCH_FETCH_PAGES,
  type MissionExecution,
  type MissionExecutionResult,
  type MissionRuntime,
  type MissionStatus,
} from "./mission-registry";
export { type AwaitStudioShipApproval } from "./missions/studio-ship/run";

export const CORE_PROMPT_FILES = {
  reader: "quarantine-reader.v1.md",
  imageReader: "quarantine-image-reader.v1.md",
  researcher: "company-xray.researcher.v1.md",
  synthesis: "company-xray.synthesis.v2.md",
  planner: "planner.v3.md",
  critic: "critic.v2.md",
  editor: "editor.v2.md",
  analyst: "automation-audit.analyst.v2.md",
  auditEditor: "automation-audit.editor.v1.md",
  designer: "build-agent.designer.v1.md",
  evalgen: "build-agent.evalgen.v1.md",
  grader: "build-agent.grader.v1.md",
  gaps: "build-agent.gaps.v1.md",
  answer: "assistant.answer.v1.md",
  rerank: "retrieval.rerank.v1.md",
  reflect: "reflect.v1.md",
  engineer: "ship-a-pr.engineer.v1.md",
  goalSynthesis: "custom-goal.synthesis.v3.md",
  goalConnectors: "custom-goal.connectors.v1.md",
  repoArchitect: "repo-xray.architect.v1.md",
  repoImprover: "repo-xray.improver.v2.md",
  gapAnalysis: "deep-research.gaps.v2.md",
  goalCoverage: "goal-coverage.v1.md",
} as const;

export const FEATURE_PROMPT_FILES = {
  ...STUDIO_PROMPT_FILES,
  ...STUDIO_CHAT_PROMPT_FILES,
  ...STUDIO_SHIP_PROMPT_FILES,
  ...STUDIO_AI_PROMPT_FILES,
  ...STUDIO_CODE_PROMPT_FILES,
  ...STUDIO_CODE_SHIP_PROMPT_FILES,
  ...STUDIO_PUBLIC_PROMPT_FILES,
  ...CUSTOM_AGENT_PROMPT_FILES,
} as const;

export const RUNTIME_PROMPT_FILES = { ...CORE_PROMPT_FILES, ...FEATURE_PROMPT_FILES } as const;

export const REFLECT_BUDGET: RunBudgetLimits = { maxTokens: 20_000, maxMicroUsd: 0 };

const inProcess = {
  knowledge: createMemoryKnowledgeStore(),
  assistants: createMemoryAssistantStore(),
};

export function inProcessStores(): { knowledge: KnowledgeStore; assistants: AssistantStore } {
  return inProcess;
}

function isRestorable(missionId: string): boolean {
  return missionRuntime(missionId)?.restorable === true;
}

export type RuntimePrompts = Record<keyof typeof RUNTIME_PROMPT_FILES, PromptFile>;

export interface RunMissionResult {
  status: MissionStatus;
}

export const RUN_BUDGETS: Record<Audience, RunBudgetLimits> = {
  "public-demo": { maxTokens: 300_000, maxMicroUsd: 0 },
  owner: { maxTokens: 600_000, maxMicroUsd: 2_000_000 },
};

export const systemResolveDns: ResolveDns = async (host) => {
  const answers = await lookup(host, { all: true, order: "verbatim" });
  return answers.map((answer) => answer.address);
};

function readRepoFile(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

export function loadPrompt(fileName: string): PromptFile {
  return parsePromptFile(fileName, readRepoFile(`../prompts/${fileName}`));
}

export function loadShippedPlaybook(key: string): Playbook | null {
  try {
    const raw = readRepoFile(`../playbooks/${key.replace(":", ".")}.house.json`);
    const parsed = PlaybookSchema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success && parsed.data.key === key && parsed.data.scope === "house"
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

async function retrievePlaybook(
  options: RunMissionOptions,
  key: string,
): Promise<PlaybookApplied | undefined> {
  if (options.playbooks === undefined) return undefined;
  const pair = await options.playbooks.read(key).catch(() => ({ workspace: null, house: null }));
  const house = pair.house ?? (options.shippedHouse ?? loadShippedPlaybook)(key);
  return (
    selectGuidance([
      { scope: "workspace", playbook: pair.workspace },
      { scope: "house", playbook: house },
    ]) ?? undefined
  );
}

export function loadModelsConfig(override?: unknown): ModelsConfig {
  return parseModelsConfig(
    override ?? (JSON.parse(readRepoFile("../../../config/models.json")) as unknown),
  );
}

export { imageModelHint, readAttachments } from "./quarantine/attachments";

export function canSeeImages(options: {
  env: Env;
  audience: Audience;
  byok?: RunByok | null | undefined;
  config?: ModelsConfig;
}): boolean {
  const byok = options.byok ?? undefined;
  return resolveChain("fast", options.env, {
    config: options.config ?? loadModelsConfig(),
    audience: options.audience,
    environment: "server",
    classification: "public",
    ...(byok === undefined ? {} : { byok }),
  }).some((entry) => entry.supportsImages === true);
}

export function resolveLearnedRouting(override?: unknown): LearnedRouting | undefined {
  if (override === null) return undefined;
  return override === undefined ? loadLearnedRouting() : checkLearnedRouting(override);
}

export function loadRuntimePrompts(provided: Partial<RuntimePrompts> = {}): RuntimePrompts {
  const entries = Object.entries(RUNTIME_PROMPT_FILES) as [keyof RuntimePrompts, string][];
  return Object.fromEntries(
    entries.map(([key, file]) => [key, provided[key] ?? loadPrompt(file)]),
  ) as RuntimePrompts;
}

export function loadCompanyXrayPrompts(): Pick<
  RuntimePrompts,
  "reader" | "researcher" | "synthesis"
> {
  const prompts = loadRuntimePrompts();
  return { reader: prompts.reader, researcher: prompts.researcher, synthesis: prompts.synthesis };
}

export function reportOwnKeyUsage(
  report: ((spend: { microUsd: number; tokens: number }) => void) | undefined,
): (event: RunEventDraft) => Promise<void> {
  return (event) => {
    if (report !== undefined && event.type === "usage.updated" && event.payload.ownKey === true)
      report({
        microUsd: event.payload.costMicroUsd,
        tokens: event.payload.inputTokens + event.payload.outputTokens,
      });
    return Promise.resolve();
  };
}

export function byokCredentialFor(
  byok: RunByok | undefined,
  entry: ChainEntry,
): RunByok["credentials"][number] | undefined {
  if (entry.credentialId === undefined || byok === undefined) return undefined;
  return byok.credentials.find((credential) => credential.credentialId === entry.credentialId);
}

export function runBudgetFor(audience: Audience, byok: RunByok | undefined): RunBudgetLimits {
  return hasByokEntries(byok)
    ? byokRunBudget(byok.caps, anyByokEntryUnpriced(byok))
    : RUN_BUDGETS[audience];
}

export function assistantPolicies(audience: Audience, byok: RunByok | undefined): Policy[] {
  const base = [audience === "public-demo" ? defaultPolicy : ownerDefaultPolicy];
  return hasByokEntries(byok)
    ? withByokSpendCap(base, runBudgetFor(audience, byok).maxMicroUsd)
    : base;
}

export function createServerProvider(
  entry: ChainEntry,
  env: Env,
  fetchImpl?: typeof fetch,
  credential?: {
    providerId: string;
    values: CredentialValues;
    pinnedAddresses?: readonly string[];
    loopback?: boolean;
  },
): ModelProvider {
  if (entry.credentialId !== undefined) {
    if (credential === undefined)
      throw new Error(`No saved key for ${entry.provider.id}; add it again in Settings`);
    return createByokProvider(entry, credential, fetchImpl);
  }
  const provider = entry.provider;
  const apiKey = provider.apiKeyEnv === undefined ? undefined : env[provider.apiKeyEnv];
  switch (provider.kind) {
    case "openai-compatible":
    case "ollama": {
      const baseUrl = resolveBaseUrl(provider, env);
      if (baseUrl === undefined) throw new Error(`Provider ${provider.id} has no baseUrl`);
      return createOpenAICompatibleProvider({
        id: provider.id,
        baseUrl,
        ...(provider.chatPath === undefined ? {} : { chatPath: provider.chatPath }),
        ...(apiKey === undefined ? {} : { apiKey }),
        ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
      });
    }
    case "anthropic":
      return createAnthropicProvider({
        id: provider.id,
        ...(apiKey === undefined ? {} : { apiKey }),
        ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
      });
    case "webllm":
      throw new Error("WebLLM runs only in the browser");
  }
}

function invalid(
  runId: string,
  emit: RunMissionOptions["emit"],
  code: string,
  message: string,
): Promise<RunMissionResult> {
  return emit({ runId, type: "run.failed", payload: { error: { code, message } } }).then(() => ({
    status: "failed" as const,
  }));
}

interface MissionResume {
  point?: ResumePoint;
  artifacts: readonly ExistingArtifact[];
  events?: readonly RunEvent[];
  playbook?: PlaybookApplied;
}

export function runMission(options: RunMissionOptions): Promise<RunMissionResult> {
  return executeMission({ ...options, emit: guardByokEmit(options.emit, options.byok) });
}

async function executeMission(
  options: RunMissionOptions,
  resume?: MissionResume,
): Promise<RunMissionResult> {
  const mission = (MISSIONS as Partial<Record<string, (typeof MISSIONS)[MissionId]>>)[
    options.missionId
  ];
  if (mission === undefined)
    return invalid(
      options.runId,
      options.emit,
      "unknown_mission",
      `Unknown mission ${options.missionId}`,
    );
  const parsed = mission.inputSchema.safeParse(options.input);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ");
    return invalid(options.runId, options.emit, "invalid_input", message.slice(0, 500));
  }
  const audience = options.context.audience;
  const now = options.now ?? (() => new Date());
  const resolveDns = options.resolveDns ?? systemResolveDns;
  const produced: { kind: string; content: unknown; artifactId: string }[] = [];
  const logged: LoggedEvent[] = [...(resume?.events ?? [])];
  const emit = async (event: RunEventDraft) => {
    logged.push({ ...event, at: now().toISOString() });
    if (event.type === "artifact.created")
      produced.push({
        artifactId: event.payload.artifactId,
        kind: event.payload.kind,
        content: event.payload.content,
      });
    if (event.type === "artifact.updated") {
      const known = produced.find((entry) => entry.artifactId === event.payload.artifactId);
      if (known !== undefined && event.payload.content !== undefined)
        known.content = event.payload.content;
    }
    await options.emit(event);
  };
  for (const artifact of resume?.artifacts ?? [])
    produced.push({
      artifactId: artifact.artifactId,
      kind: artifact.kind,
      content: artifact.content,
    });
  const config = loadModelsConfig(options.modelsConfig);
  const learnedRouting = resolveLearnedRouting(options.learnedRouting);
  const ctx = createRunContext({
    runId: options.runId,
    workspaceId: options.workspaceId ?? "unscoped",
    audience,
    classification: options.context.classification,
    config,
    env: options.env,
    missionId: mission.id,
    ...(learnedRouting === undefined ? {} : { learnedRouting }),
    ...(options.health === undefined ? {} : { health: options.health }),
    emitter: createRunEmitter(emit, resume?.events),
    budget: new Budget({ run: runBudgetFor(audience, options.byok) }),
    policies: missionPolicies(mission.id, audience, options).map((policy) =>
      withConnectorAccess(policy, options.connections?.hosts ?? [], {
        capabilities: MISSION_RUNTIMES[mission.id].fixedCapabilities !== true,
      }),
    ),
    ...(options.connections === undefined
      ? {}
      : {
          connectorTools: options.connections.tools,
          ...(options.connections.approvals === undefined
            ? {}
            : { approvals: options.connections.approvals }),
        }),
    createProvider: (entry) =>
      createServerProvider(
        entry,
        options.env,
        options.fetchImpl,
        byokCredentialFor(options.byok, entry),
      ),
    ...(options.byok === undefined ? {} : { byok: options.byok }),
    environment: "server",
    ...(options.latency === undefined ? {} : { latency: options.latency }),
    quality: resolveQuality(options.quality, options.qualityTimeouts),
    now,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const fetcher = createFetcher({
    fetchImpl:
      options.fetchImpl ??
      createPinnedFetch(resolveDns, { maxResponseBytes: RESEARCH_MAX_RESPONSE_BYTES }),
    resolveDns,
    now,
    maxPages: MISSION_RUNTIMES[mission.id].fetchPages,
    hostGate: new HostPoliteness({
      now: () => now().getTime(),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });
  const prompts = loadRuntimePrompts(options.prompts);
  const restorable = MISSION_RUNTIMES[mission.id].restorable;
  const point =
    resume?.point === undefined
      ? undefined
      : restorable
        ? resume.point
        : { ...resume.point, completed: new Map(), failed: new Set<string>() };
  const key = playbookKey(mission.id, parsed.data);
  const playbook = resume === undefined ? await retrievePlaybook(options, key) : resume.playbook;
  const run = {
    ...(options.awaitPlanApproval === undefined
      ? {}
      : { awaitPlanApproval: options.awaitPlanApproval }),
    ...(options.planApprover === undefined ? {} : { approver: options.planApprover }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(point === undefined ? {} : { resume: point }),
    ...(playbook === undefined ? {} : { playbook }),
  };
  const notes =
    options.memory === undefined ? [] : memoryNotes(await options.memory.read().catch(() => []));
  const outcome = await MISSION_RUNTIMES[mission.id].execute({
    options,
    ctx,
    input: parsed.data,
    audience,
    config,
    fetcher,
    prompts,
    run,
    notes,
    stores: {
      knowledge: options.knowledge ?? inProcess.knowledge,
      assistants: options.assistants ?? inProcess.assistants,
    },
    ...(restorable && resume !== undefined
      ? {
          existingArtifacts: resume.artifacts,
          ...(resume.events === undefined ? {} : { priorEvents: resume.events }),
        }
      : {}),
  });
  if ("invalid" in outcome)
    return invalid(options.runId, options.emit, outcome.invalid.code, outcome.invalid.message);
  const status = outcome.status;
  if (status === "yielded") return { status };
  if (status === "completed" && options.memory !== undefined)
    await recordRunMemory(options.memory, {
      runId: options.runId,
      missionId: mission.id,
      input: parsed.data,
      at: now().toISOString(),
      artifacts: produced,
    }).catch(() => undefined);
  if (options.playbooks !== undefined && options.signal?.aborted !== true)
    await learnFromRun(options, {
      key,
      missionId: mission.id,
      input: parsed.data,
      events: logged,
      config,
      prompt: prompts.reflect,
      now,
    }).catch(() => undefined);
  return { status };
}

async function learnFromRun(
  options: RunMissionOptions,
  run: {
    key: string;
    missionId: string;
    input: unknown;
    events: readonly LoggedEvent[];
    config: ModelsConfig;
    prompt: PromptFile;
    now: () => Date;
  },
): Promise<void> {
  const store = options.playbooks;
  if (store === undefined) return;
  const audience = options.context.audience;
  const ctx = createRunContext({
    runId: `${options.runId}-reflect`,
    workspaceId: options.workspaceId ?? "unscoped",
    audience,
    classification: options.context.classification,
    config: run.config,
    env: options.env,
    emitter: createRunEmitter(reportOwnKeyUsage(options.onOwnKeyUsage)),
    budget: new Budget({
      run: hasByokEntries(options.byok)
        ? {
            maxTokens: REFLECT_BUDGET.maxTokens,
            maxMicroUsd: runBudgetFor(audience, options.byok).maxMicroUsd,
          }
        : REFLECT_BUDGET,
    }),
    policies: assistantPolicies(audience, options.byok),
    createProvider: (entry) =>
      createServerProvider(
        entry,
        options.env,
        options.fetchImpl,
        byokCredentialFor(options.byok, entry),
      ),
    ...(options.byok === undefined ? {} : { byok: options.byok }),
    ...(options.health === undefined ? {} : { health: options.health }),
    environment: "server",
    ...(options.latency === undefined ? {} : { latency: options.latency }),
    now: run.now,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });
  const graderScore = options.graderScore?.(run.events);
  const lessons = await reflectRun(
    {
      runId: options.runId,
      frame: { missionId: run.missionId, input: run.input },
      events: run.events,
      ...(graderScore === undefined ? {} : { graderScore }),
    },
    run.key,
    { ctx, prompt: run.prompt },
  );
  await recordRunLessons(store, lessons, {
    audience,
    ...(options.houseLearning === undefined ? {} : { houseLearning: options.houseLearning }),
  });
}

export interface ResumeMissionOptions extends Omit<RunMissionOptions, "missionId" | "input"> {
  events: readonly RunEvent[];
  lease?: RunLease;
}

export interface ResumeMissionResult {
  status: MissionStatus | "busy";
  resumed: boolean;
  skippedSteps: string[];
  rerunSteps: string[];
}

function appliedPlaybook(events: readonly RunEvent[]): { playbook?: PlaybookApplied } {
  const applied = events.find((event) => event.type === "playbook.applied");
  return applied?.type === "playbook.applied" ? { playbook: applied.payload } : {};
}

export async function resumeMission(given: ResumeMissionOptions): Promise<ResumeMissionResult> {
  const options = { ...given, emit: guardByokEmit(given.emit, given.byok) };
  const analysis = analyseForResume(options.events);
  if (analysis.kind === "finished")
    return { status: analysis.status, resumed: false, skippedSteps: [], rerunSteps: [] };
  const restorable = isRestorable(analysis.missionId);
  const skippedSteps = restorable ? analysis.completedSteps : [];
  const rerunSteps = restorable
    ? analysis.rerunSteps
    : (analysis.point?.steps.map((step) => step.id) ?? []);
  const execute = (signal: AbortSignal | undefined, held: () => boolean = () => true) =>
    executeMission(
      {
        ...options,
        emit: (event) => (held() ? options.emit(event) : Promise.reject(new LeaseLostError())),
        missionId: analysis.missionId as MissionId,
        input: analysis.input,
        workspaceId: options.workspaceId ?? analysis.workspaceId,
        ...(signal === undefined ? {} : { signal }),
      },
      {
        ...(analysis.point === undefined ? {} : { point: analysis.point }),
        artifacts: analysis.artifacts,
        events: options.events,
        ...appliedPlaybook(options.events),
      },
    );
  if (options.lease === undefined) {
    const result = await execute(options.signal);
    return { status: result.status, resumed: true, skippedSteps, rerunSteps };
  }
  const held = await holdLease(options.lease, options.signal, execute);
  if (!held.acquired) return { status: "busy", resumed: false, skippedSteps: [], rerunSteps: [] };
  return { status: held.value.status, resumed: true, skippedSteps, rerunSteps };
}

export const CHAT_BUDGETS: Record<Audience, RunBudgetLimits> = {
  "public-demo": { maxTokens: 40_000, maxMicroUsd: 0 },
  owner: { maxTokens: 60_000, maxMicroUsd: 200_000 },
};

export interface AnswerQuestionOptions extends AnswerQuestionInput {
  onOwnKeyUsage?: (spend: { microUsd: number; tokens: number }) => void;
  byok?: RunByok;
  env: Record<string, string | undefined>;
  audience: Audience;
  assistants?: AssistantStore;
  knowledge?: KnowledgeStore;
  embeddings?: EmbeddingProvider | null;
  modelsConfig?: unknown;
  prompts?: Partial<RuntimePrompts>;
  rateLimit?: RateLimitHook;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  latency?: LatencyMode;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export function answerQuestion(options: AnswerQuestionOptions): AsyncGenerator<AnswerEvent> {
  const config = loadModelsConfig(options.modelsConfig);
  const prompts = loadRuntimePrompts(options.prompts);
  const embeddings =
    options.embeddings === null
      ? undefined
      : (options.embeddings ??
        resolveEmbeddings({
          config,
          env: options.env,
          audience: options.audience,
          classification: "public",
          ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
        }));
  return answerWithAssistant(
    {
      assistants: options.assistants ?? inProcess.assistants,
      knowledge: options.knowledge ?? inProcess.knowledge,
      embeddings,
      prompts: { answer: prompts.answer, rerank: prompts.rerank },
      ...(options.rateLimit === undefined ? {} : { rateLimit: options.rateLimit }),
      context: (assistantId) =>
        createRunContext({
          runId: `chat-${assistantId}`,
          workspaceId: "assistant",
          audience: options.audience,
          classification: "public",
          config,
          env: options.env,
          emitter: createRunEmitter(reportOwnKeyUsage(options.onOwnKeyUsage)),
          budget: new Budget({
            run: hasByokEntries(options.byok)
              ? byokRunBudget(options.byok.caps, anyByokEntryUnpriced(options.byok))
              : CHAT_BUDGETS[options.audience],
          }),
          policies: assistantPolicies(options.audience, options.byok),
          createProvider: (entry) =>
            createServerProvider(
              entry,
              options.env,
              options.fetchImpl,
              byokCredentialFor(options.byok, entry),
            ),
          ...(options.byok === undefined ? {} : { byok: options.byok }),
          environment: "server",
          ...(options.latency === undefined ? {} : { latency: options.latency }),
          ...(options.now === undefined ? {} : { now: options.now }),
          ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        }),
    },
    {
      assistantId: options.assistantId,
      question: options.question,
      ...(options.history === undefined ? {} : { history: options.history }),
    },
  );
}

export const STUDIO_ASK_BUDGETS: Record<Audience, RunBudgetLimits> = {
  "public-demo": { maxTokens: 40_000, maxMicroUsd: 0 },
  owner: { maxTokens: 60_000, maxMicroUsd: 200_000 },
};

export interface StudioAskContextOptions {
  label: string;
  onOwnKeyUsage?: (spend: { microUsd: number; tokens: number }) => void;
  byok?: RunByok;
  env: Record<string, string | undefined>;
  audience: Audience;
  modelsConfig?: unknown;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  latency?: LatencyMode;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  createProvider?: (entry: ChainEntry) => ModelProvider;
}

export function createStudioAskContext(options: StudioAskContextOptions) {
  return createRunContext({
    runId: `studio-ask-${options.label}`,
    workspaceId: "studio-ask",
    audience: options.audience,
    classification: "public",
    config: loadModelsConfig(options.modelsConfig),
    env: options.env,
    emitter: createRunEmitter(reportOwnKeyUsage(options.onOwnKeyUsage)),
    budget: new Budget({
      run: hasByokEntries(options.byok)
        ? byokRunBudget(options.byok.caps, anyByokEntryUnpriced(options.byok))
        : STUDIO_ASK_BUDGETS[options.audience],
    }),
    policies: assistantPolicies(options.audience, options.byok),
    createProvider:
      options.createProvider ??
      ((entry) =>
        createServerProvider(
          entry,
          options.env,
          options.fetchImpl,
          byokCredentialFor(options.byok, entry),
        )),
    ...(options.byok === undefined ? {} : { byok: options.byok }),
    environment: "server",
    ...(options.latency === undefined ? {} : { latency: options.latency }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

export {
  STUDIO_ASK_LIMITS,
  STUDIO_CHAT_PROMPT_FILES,
  UNAVAILABLE_COPY as STUDIO_ASK_UNAVAILABLE,
  draftStudioPlan,
  enhanceStudioRequest,
  quarantineText,
  streamStudioChat,
  type StudioEnhanceResult,
  type StudioPlanResult,
  type StudioProjectContext,
} from "./missions/studio-chat";
export { AnswerQuestionInputSchema, type RateLimitHook } from "./missions/build-agent/chat";
export {
  MAX_QUALITY_TIMEOUTS,
  QUALITY_MODES,
  resolveQuality,
  type QualityMode,
  type QualitySettings,
  type QualityTimeouts,
} from "./agent/context";
export {
  analyseForResume,
  type ExistingArtifact,
  type ResumeAnalysis,
} from "./durable/checkpoints";
export { LeaseLostError, createMemoryLeases, holdLease } from "./durable/lease";
export {
  createOpenAICompatibleEmbeddings,
  embedAll,
  EmbeddingError,
  resolveEmbeddings,
  type EmbeddingProvider,
} from "./knowledge/embeddings";
export { chunkPage, CHUNK_DEFAULTS } from "./knowledge/chunker";
export {
  createMemoryKnowledgeStore,
  createMemoryMemoryStore,
  lexicalTerms,
} from "./knowledge/memory-store";
export { reciprocalRankFusion, retrieve, RETRIEVAL_DEFAULTS } from "./knowledge/retrieve";
export { memoryNotes, recordRunMemory, MEMORY_KEYS } from "./knowledge/workspace-memory";
export { assistantIdForRun, type AgentAssistantLink } from "./missions/build-agent/run";
export {
  type AgentChildRunRequest,
  type CustomAgentMissionDeps,
} from "./missions/custom-agent/run";
export * from "./connectors";
export * from "./tools/approvals";
export {
  createPinnedFetch,
  PINNED_FETCH_MAX_RESPONSE_BYTES,
  RESEARCH_MAX_RESPONSE_BYTES,
  ResponseTooLargeError,
} from "./tools/node-fetch";
export { type FindInstallation } from "./missions/ship-a-pr/run";
export { readGitHubAppConfig, type GitHubAppClient } from "./github/app";
export {
  SandboxCredentialRefusedError,
  SandboxUnavailableError,
  createSandboxProvider,
  createVercelSandboxProvider,
  sandboxKindFor,
  type Sandbox,
  type SandboxProvider,
  type VercelSandboxCredentials,
  type VercelSdkLoader,
  VERCEL_SANDBOX_LIMITS,
} from "./sandbox";
export * from "./hosting";
export {
  LEARNED_ROUTING_FILE,
  checkLearnedRouting,
  loadLearnedRouting,
  resetLearnedRoutingLog,
  type LearnedRoutingSource,
  type RoutingLog,
} from "./routing/load";
export { STUDIO_NOT_AVAILABLE, type StudioRunDependencies } from "./missions/studio/run";
export {
  BUILD_BATCH_COPY,
  BuildBatchInputSchema,
  createMemoryBuildQueue,
  foldBuildBatch,
  type BuildBatchInput,
  type BuildBatchMissionDeps,
  type BuildStartResult,
} from "./missions/build-batch";
export { type StudioShipRunDependencies } from "./missions/studio-ship/run";
export {
  checkExtensionManifest,
  createCodeSandboxRunner,
  isCodeSandboxReady,
  loadCodeTemplates,
  parseDiagnostics,
} from "./studio-code";
export {
  DeployHandoffError,
  createDeployHandoff,
  isFullStackReady,
  smokeHarnessSource,
} from "./studio-fullstack";
export {
  createEmbedScanner,
  createPublicPageScanner,
  isPublicScannerReady,
  scanHostedFiles,
} from "./studio-public";
export {
  STUDIO_CODE_NOT_AVAILABLE,
  type StudioCodeRunDependencies,
} from "./missions/studio-code/run";
export {
  STUDIO_CODE_SHIP_COPY,
  STUDIO_CODE_SHIP_FAILURES,
  STUDIO_CODE_SHIP_NOT_AVAILABLE,
  type StudioCodeShipRunDependencies,
} from "./missions/studio-code-ship/run";
export {
  STUDIO_PUBLIC_NOT_AVAILABLE,
  type StudioPublicRunDependencies,
} from "./missions/studio-public/run";
export {
  STUDIO_EMBED_FAILURES,
  STUDIO_EMBED_NOT_AVAILABLE,
  type StudioEmbedRunDependencies,
} from "./missions/studio-embed/run";
export {
  answerFromProject,
  createProjectKnowledge,
  isStudioAssistantReady,
  runAiFeature,
  type StudioAiCall,
  type StudioAiResult,
} from "./missions/studio-assistant";
export {
  ASSISTANT_LIMITS,
  GATEWAY_GUARDS,
  aiUsageToday,
  createStudioAiGateway,
  gatewayError,
  gatewayPreflight,
  gatewayResponse,
  runStudioAi,
  type AiProjectSource,
  type AiUsageToday,
  type GatewayGuard,
  type GatewayOutcome,
  type StudioAiGateway,
  type StudioAiGatewayDeps,
  type StudioAiPrompts,
} from "./missions/studio-assistant";
export { extractPage, pageSourceText } from "./crawl/extract";
