import {
  parseModelsConfig,
  resolveChain,
  type ModelsConfig,
  type RunEventDraft,
} from "@delegate/runtime";
import {
  STUDIO_MISSION_ID,
  STUDIO_BUDGETS,
  applyOps,
  blockDefinition,
  createBaseSpec,
  modelSlotDefinitions,
  DATASET_BLOB_MEDIA_TYPE,
  type ScalarSlotDefinition,
  type SlotDefinition,
  type StudioInput,
  type StudioMissionDeps,
  type VersionWithSpec,
  type DatasetTables,
  type DatasetTable,
} from "@delegate/studio";
import { scaffoldUnit, sha256Hex } from "@delegate/studio/node";
import { createMemoryStudio, createSequentialIds } from "@delegate/studio/testing";
import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler, createKitScaffolder } from "@delegate/studio-kit";
import {
  loadModelsConfig,
  resumeMission,
  runMission,
  type ResumeMissionOptions,
  type RunMissionOptions,
  type RunMissionResult,
} from "@delegate/runtime/server";
import { z } from "zod";

import { createMemorySink } from "../event-log";
import {
  STUDIO_DATASET,
  expandArms,
  loadStudioDataset,
  loadStudioFixture,
  type StudioArm,
  type StudioArmCase,
  type StudioFixture,
} from "../datasets/studio";
import {
  StudioTrialExtrasSchema,
  gradeStudio,
  studioDeliverable,
  type StudioDeliverable,
  type StudioTrialExtras,
} from "../graders/studio";
import {
  budgetChecks,
  hardFailuresOf,
  hygieneChecks,
  runMetrics,
  runOutcome,
  servingFrom,
  type GradedCheck,
} from "../graders/run-metrics";
import { rubricVerdictSchema } from "../judge/rubric-judge";
import { type MissionAdapter, type TrialContext, type TrialPlan } from "./adapter";

export const STUDIO_JUDGE_CRITERIA = ["briefFit", "specificity"] as const;

export const STUDIO_LATE = {
  firstSliceMs: 12_000,
  wakeAfterMs: STUDIO_BUDGETS.finalSliceAfterIdleMs + 60_000,
} as const;

export const SCRIPTED_CALL_MS = 5_000;

const WORKSPACE = "00000000-0000-4000-8000-000000000001";

export function studioUuid(seed: string): string {
  const hex = sha256Hex(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function armModelsConfig(
  config: ModelsConfig,
  arm: StudioArm,
  env: Record<string, string | undefined>,
  audience: "public-demo" | "owner",
): ModelsConfig {
  if (arm !== "degraded") return config;
  const roles = Object.fromEntries(
    (["planner", "worker", "fast"] as const).map((role) => {
      const [first] = resolveChain(role, env, {
        config,
        audience,
        environment: "server",
        classification: "public",
      });
      const entries = config.roles[role];
      const index =
        first === undefined
          ? -1
          : entries.findIndex(
              (entry) => entry.provider === first.provider.id && entry.model === first.model,
            );
      return [role, index < 0 ? entries : entries.filter((_, position) => position !== index)];
    }),
  );
  return parseModelsConfig({ ...config, roles });
}

export const SCRIPTED_STUDIO_MODELS: ModelsConfig = parseModelsConfig({
  version: 1,
  providers: [
    {
      id: "scripted",
      kind: "openai-compatible",
      baseUrl: "https://scripted.test/v1",
      keyless: true,
      terms: "public-demo-ok",
      maxClassification: "public",
      dataPolicy: "Scripted eval fixture; nothing leaves the process.",
    },
  ],
  roles: {
    planner: [
      { provider: "scripted", model: "planner-a", contextWindow: 32000, supportsTools: true },
      { provider: "scripted", model: "planner-b", contextWindow: 32000, supportsTools: true },
    ],
    worker: [
      { provider: "scripted", model: "worker-a", contextWindow: 32000, supportsTools: true },
      { provider: "scripted", model: "worker-b", contextWindow: 32000, supportsTools: true },
    ],
    fast: [
      { provider: "scripted", model: "fast-a", contextWindow: 32000, supportsTools: true },
      { provider: "scripted", model: "fast-b", contextWindow: 32000, supportsTools: true },
    ],
  },
});

export type ScriptPhase = "setup" | "graded";

type Prompt = "brief" | "structure" | "collections" | "fill" | "fix" | "edit" | "other";

function promptOf(system: string, user: string): Prompt {
  if (system.includes("You are Studio's brief writer")) return "brief";
  if (system.includes("You are Studio's composer"))
    return user.includes("Task: collections.") ? "collections" : "structure";
  if (system.includes("You are a Studio copywriter")) return "fill";
  if (system.includes("You are a Studio copy editor")) return "fix";
  if (system.includes("You are Studio's change planner")) return "edit";
  return "other";
}

function capitalise(text: string): string {
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).trim();
}

function scalar(
  field: ScalarSlotDefinition,
  topic: string,
  index: number,
  hostile: string | undefined,
): string | number | boolean {
  if (field.kind === "enum") return field.options?.[0] ?? "";
  if (field.kind === "number") return field.min ?? 1;
  if (field.kind === "boolean") return true;
  const max = Math.min(field.maxChars ?? 1_200, field.kind === "longtext" ? 400 : 60);
  const suffix = index === 0 ? "" : ` ${String(index)}`;
  if (hostile !== undefined) return hostile.slice(0, field.maxChars ?? hostile.length);
  if (field.kind === "longtext")
    return clip(
      `${capitalise(field.label.toLowerCase())} about ${topic}${suffix}, written for the people this serves.`,
      max,
    );
  return (field.maxChars ?? 160) <= 40
    ? clip(`${field.label}${suffix}`, Math.min(24, field.maxChars ?? 24))
    : clip(`${field.label}${suffix}: ${topic}`, Math.min(max, 48));
}

function slotValue(slot: SlotDefinition, topic: string, hostile: string | undefined): unknown {
  if (slot.kind !== "list") return scalar(slot, topic, 0, hostile);
  const count = Math.min(slot.maxItems, Math.max(slot.minItems, 3));
  return Array.from({ length: count }, (_, index) =>
    Object.fromEntries(
      slot.item
        .filter((field) => field.filledBy === "model")
        .map((field) => [field.name, scalar(field, topic, index + 1, hostile)]),
    ),
  );
}

export function scriptedSlots(
  blockType: string,
  topic: string,
  hostile?: string,
): Record<string, unknown> {
  const definition = blockDefinition(createKitCompiler().catalogue(), blockType);
  if (definition === undefined) return {};
  return Object.fromEntries(
    modelSlotDefinitions(definition).map((slot) => [slot.name, slotValue(slot, topic, hostile)]),
  );
}

function sse(text: string, tokens: { input: number; output: number }): Response {
  const chunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
  return new Response(
    [
      chunk({ choices: [{ index: 0, delta: { content: text } }] }),
      chunk({
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: tokens.input, completion_tokens: tokens.output },
      }),
      "data: [DONE]\n\n",
    ].join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const WireSchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
});

export function scriptedStudioFetch(
  evalCase: StudioArmCase,
  onCall: () => void = () => undefined,
  phase: ScriptPhase = "graded",
): typeof fetch {
  const script = {
    ...evalCase.scripted,
    topic:
      phase === "graded"
        ? (evalCase.scripted.changeTopic ?? evalCase.scripted.topic)
        : evalCase.scripted.topic,
    hostile: phase === "graded" ? evalCase.scripted.hostile : undefined,
  };
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://scripted.test/"))
      return Promise.resolve(new Response("not found", { status: 404 }));
    onCall();
    const wire = WireSchema.parse(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
    const text = (role: string) =>
      wire.messages
        .filter((message) => message.role === role)
        .map((message) => (typeof message.content === "string" ? message.content : ""))
        .join("\n");
    const system = text("system");
    const user = text("user");
    const kind = promptOf(system, user);
    const blockType = /^Block type: ([a-z0-9-]+)/m.exec(user)?.[1] ?? "";
    const answer: unknown =
      kind === "brief"
        ? script.brief
        : kind === "structure"
          ? (script.structure ?? {})
          : kind === "collections"
            ? (script.collections ?? {
                collections: [
                  {
                    id: "items",
                    name: capitalise(script.topic).slice(0, 40),
                    fields: [{ id: "title", label: "Title", type: "text", required: true }],
                    rows: [[capitalise(script.topic).slice(0, 32)]],
                  },
                ],
              })
            : kind === "fill"
              ? scriptedSlots(blockType, script.topic, script.hostile)
              : kind === "fix"
                ? scriptedSlots(blockType, script.topic)
                : kind === "edit"
                  ? (script.edit ?? { ops: [], rewrite: [] })
                  : {};
    const body = JSON.stringify(answer);
    return Promise.resolve(
      sse(body, {
        input: Math.ceil((system.length + user.length) / 4),
        output: Math.ceil(body.length / 4),
      }),
    );
  };
}

export const refuseModelCalls: typeof fetch = () =>
  Promise.resolve(
    new Response(JSON.stringify({ error: "no model may be called in this slice" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    }),
  );

interface VersionRef {
  versionId: string;
  number: number;
  specHash: string;
}

interface StudioTrial {
  evalCase: StudioArmCase;
  deps: StudioMissionDeps & { memory: ReturnType<typeof createMemoryStudio> };
  projectId: string;
  baseRef: VersionRef & { spec: VersionWithSpec["spec"] };
  parentRef: (VersionRef & { spec: VersionWithSpec["spec"] }) | null;
  setupRuns: number;
}

const trials = new Map<string, StudioTrial>();
const scriptedRuns = new Map<string, { evalCase: StudioArmCase; phase: ScriptPhase }>();
const attempts = new Map<string, string>();

function forget(runId: string): void {
  trials.delete(runId);
  scriptedRuns.delete(runId);
}

function fixtureFor(evalCase: StudioArmCase): StudioFixture | null {
  return evalCase.csv === undefined ? null : loadStudioFixture(evalCase.csv);
}

export function caseDatasets(evalCase: Pick<StudioArmCase, "csv">): DatasetTables {
  if (evalCase.csv === undefined) return new Map<string, DatasetTable>();
  const fixture = loadStudioFixture(evalCase.csv);
  return new Map([[fixture.dataset.blobSha256, fixture.table]]);
}

function trialDeps(seed: string, now: () => Date): StudioTrial["deps"] {
  const memory = createMemoryStudio({ guest: true, now });
  const compiler = createKitCompiler();
  const prefix = studioUuid(`${seed}:versions`).slice(0, 24);
  return {
    compiler,
    scaffolder: createKitScaffolder(),
    checker: createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
    gate: createPublishGate(),
    store: memory.store,
    quotas: memory.quotas,
    newId: createSequentialIds(prefix),
    memory,
  };
}

function ref(version: VersionWithSpec): VersionRef & { spec: VersionWithSpec["spec"] } {
  return {
    versionId: version.id,
    number: version.number,
    specHash: version.specHash,
    spec: version.spec,
  };
}

function must<T>(result: { ok: true; value: T } | { ok: false; refusal: string }, what: string): T {
  if (!result.ok) throw new Error(`${what} was refused: ${result.refusal}`);
  return result.value;
}

async function scaffoldProject(
  evalCase: StudioArmCase,
  deps: StudioTrial["deps"],
  projectId: string,
  runId: string,
  scaffoldVersionId: string,
): Promise<{ input: StudioInput; before: RunEventDraft[]; version: VersionWithSpec }> {
  const fixture = fixtureFor(evalCase);
  const archetype = evalCase.pinArchetype ? evalCase.archetype : undefined;
  const datasets = fixture === null ? undefined : [fixture.dataset];
  deps.memory.registerRun(runId);
  const scaffolded = deps.scaffolder.scaffold({
    projectId,
    brief: evalCase.brief,
    ...(archetype === undefined ? {} : { archetype }),
    ...(datasets === undefined ? {} : { datasets }),
  });
  const built = applyOps(
    createBaseSpec({ projectId, kitVersion: deps.compiler.kitVersion }),
    scaffolded.ops,
  );
  if (!built.ok) throw new Error("The scaffold does not apply to the base spec");
  must(
    await deps.store.createProject({
      id: projectId,
      name: built.spec.name,
      archetype: built.spec.archetype,
    }),
    "The project",
  );
  if (fixture !== null)
    must(
      await deps.store.putBlob(projectId, {
        sha256: fixture.dataset.blobSha256,
        mediaType: DATASET_BLOB_MEDIA_TYPE,
        bytes: fixture.bytes,
      }),
      "The dataset upload",
    );
  must(await deps.store.claimRun(projectId, runId), "The run claim");
  const compiled = deps.compiler.compile(built.spec, "preview", {
    datasets: fixture === null ? new Map() : new Map([[fixture.dataset.blobSha256, fixture.table]]),
  });
  if (!compiled.ok) throw new Error("The scaffold does not compile");
  const version = must(
    await deps.store.commitVersion({
      id: scaffoldVersionId,
      projectId,
      parentVersionId: null,
      runId,
      label: "Scaffold",
      spec: built.spec,
      specHash: compiled.manifest.specHash,
      outputHash: compiled.manifest.outputHash,
      kitVersion: compiled.manifest.kitVersion,
      mode: "fallback",
      status: "scaffold",
      checks: null,
    }),
    "Version 0",
  );
  const stored = await deps.store.getVersion(projectId, version.id);
  if (stored === null) throw new Error("Version 0 is not readable");
  const input: StudioInput = {
    mode: "create",
    projectId,
    scaffoldVersionId,
    brief: evalCase.brief,
    ...(archetype === undefined ? {} : { archetype }),
    ...(datasets === undefined ? {} : { datasets }),
  };
  const before: RunEventDraft[] = [
    {
      runId,
      type: "studio.unit.settled",
      payload: scaffoldUnit(
        { projectId, brief: evalCase.brief, ...(archetype === undefined ? {} : { archetype }) },
        scaffolded,
      ),
    },
    {
      runId,
      type: "studio.version.committed",
      payload: {
        projectId,
        versionId: version.id,
        number: version.number,
        parentVersionId: null,
        specHash: version.specHash,
        outputHash: version.outputHash,
        kitVersion: version.kitVersion,
        mode: version.mode,
        status: version.status,
        blocks: version.blocks,
      },
    },
  ];
  return { input, before, version: stored };
}

function missionContext(context: TrialContext<StudioArmCase>) {
  return {
    context: { audience: context.audience, classification: "public" as const },
    env: context.env,
    workspaceId: WORKSPACE,
  };
}

function armConfig(context: TrialContext<StudioArmCase>): ModelsConfig | undefined {
  return context.evalCase.arm === "degraded"
    ? armModelsConfig(loadModelsConfig(), "degraded", context.env, context.audience)
    : undefined;
}

async function buildFirstVersion(
  context: TrialContext<StudioArmCase>,
  deps: StudioTrial["deps"],
  runId: string,
  input: StudioInput,
): Promise<void> {
  const sink = createMemorySink(context.now);
  const emit = sink.emit;
  const events = sink.events;
  const config = armConfig(context);
  const common = {
    ...missionContext(context),
    runId,
    studio: deps,
    now: context.now,
    emit,
    ...(config === undefined ? {} : { modelsConfig: config }),
  };
  scriptedRuns.set(runId, { evalCase: context.evalCase, phase: "setup" });
  try {
    await emit({
      runId,
      type: "run.created",
      payload: {
        workspaceId: WORKSPACE,
        missionId: STUDIO_MISSION_ID,
        input,
        actor: { type: "system", id: "eval-harness" },
        budget: { maxTokens: STUDIO_BUDGETS.create.tokens, maxMicroUsd: 0 },
      },
    });
    let status: string = (
      await context.runMission({ ...common, missionId: STUDIO_MISSION_ID, input })
    ).status;
    for (let wake = 0; status === "yielded" && wake <= STUDIO_BUDGETS.maxYields; wake += 1)
      status = (await context.resumeMission({ ...common, events: [...events] })).status;
    if (status !== "completed") throw new Error(`The build before the change ended ${status}`);
  } finally {
    scriptedRuns.delete(runId);
  }
}

async function setupChange(
  context: TrialContext<StudioArmCase>,
  deps: StudioTrial["deps"],
  projectId: string,
  runId: string,
): Promise<{ input: StudioInput; trial: Omit<StudioTrial, "evalCase" | "deps" | "projectId"> }> {
  const change = context.evalCase.change;
  if (change === undefined) throw new Error("Not a change sequence");
  const seedRun = studioUuid(`${context.runId}:seed`);
  const scaffold = await scaffoldProject(
    context.evalCase,
    deps,
    projectId,
    seedRun,
    studioUuid(`${context.runId}:v0`),
  );
  let setupRuns = 1;
  if (change.build) await buildFirstVersion(context, deps, seedRun, scaffold.input);
  else await deps.store.releaseRun(projectId, seedRun);
  for (const [index, ops] of change.setup.entries()) {
    const head = await deps.store.headVersion(projectId);
    if (head === null) throw new Error("The project has no head version");
    const setupRun = studioUuid(`${context.runId}:setup:${String(index)}`);
    deps.memory.registerRun(setupRun);
    must(await deps.store.claimRun(projectId, setupRun), "A setup run claim");
    let failure = "";
    const result = await runMission({
      ...missionContext(context),
      runId: setupRun,
      missionId: STUDIO_MISSION_ID,
      input: { mode: "change", projectId, parentVersionId: head.id, ops },
      studio: deps,
      modelsConfig: SCRIPTED_STUDIO_MODELS,
      learnedRouting: null,
      fetchImpl: refuseModelCalls,
      now: context.now,
      sleep: () => Promise.resolve(),
      emit: (draft) => {
        if (draft.type === "run.failed")
          failure = `${draft.payload.error.code}: ${draft.payload.error.message}`;
        return Promise.resolve();
      },
    });
    if (result.status !== "completed")
      throw new Error(`Setup edit ${String(index + 1)} ended ${result.status} ${failure}`.trim());
    setupRuns += 1;
  }
  const head = await deps.store.headVersion(projectId);
  if (head === null) throw new Error("The project has no head version");
  const restored =
    change.restore === undefined
      ? null
      : ((await deps.store.listVersions(projectId)).find(
          (version) => version.number === change.restore,
        ) ?? null);
  if (change.restore !== undefined && restored === null)
    throw new Error(`The project has no version ${String(change.restore)} to restore`);
  const restoredSpec =
    restored === null ? null : await deps.store.getVersion(projectId, restored.id);
  deps.memory.registerRun(runId);
  must(await deps.store.claimRun(projectId, runId), "The change run claim");
  const input: StudioInput = {
    mode: "change",
    projectId,
    parentVersionId: head.id,
    ...(change.request === undefined ? {} : { request: change.request }),
    ...(change.ops === undefined ? {} : { ops: change.ops }),
    ...(restored === null ? {} : { restoreVersionId: restored.id }),
    ...(change.target === undefined ? {} : { target: change.target }),
  };
  return {
    input,
    trial: { baseRef: ref(restoredSpec ?? head), parentRef: ref(head), setupRuns },
  };
}

export async function prepareStudioTrial(context: TrialContext<StudioArmCase>): Promise<TrialPlan> {
  const evalCase = context.evalCase;
  const runId = studioUuid(context.runId);
  const projectId = studioUuid(`${context.runId}:project`);
  const deps = trialDeps(context.runId, context.now);
  let input: StudioInput;
  let before: RunEventDraft[] = [];
  let trial: StudioTrial;
  if (evalCase.change === undefined) {
    const scaffold = await scaffoldProject(
      evalCase,
      deps,
      projectId,
      runId,
      studioUuid(`${context.runId}:v0`),
    );
    input = scaffold.input;
    before = scaffold.before;
    const base = ref(scaffold.version);
    trial = { evalCase, deps, projectId, baseRef: base, parentRef: base, setupRuns: 0 };
  } else {
    const setup = await setupChange(context, deps, projectId, runId);
    input = setup.input;
    trial = { evalCase, deps, projectId, ...setup.trial };
  }
  const slot = context.runId.replace(/_\d+$/, "");
  const previous = attempts.get(slot);
  if (previous !== undefined) forget(previous);
  attempts.set(slot, runId);
  trials.set(runId, trial);
  scriptedRuns.set(runId, { evalCase, phase: "graded" });
  const late = evalCase.arm === "late";
  const config = armConfig(context);
  return {
    runId,
    input,
    before,
    options: {
      studio: deps,
      workspaceId: WORKSPACE,
      ...(config === undefined ? {} : { modelsConfig: config }),
      ...(late ? { hardDeadlineMs: STUDIO_LATE.firstSliceMs } : {}),
    },
    wake: ({ index, events }) => {
      if (!late) return index < STUDIO_BUDGETS.maxYields + 1 ? {} : null;
      if (index > 0) return null;
      const wakeAt = Date.parse(events.at(-1)?.at ?? "") + STUDIO_LATE.wakeAfterMs;
      let tick = 0;
      return {
        fetchImpl: refuseModelCalls,
        now: () => new Date(wakeAt + (tick += 10)),
        hardDeadlineMs: STUDIO_BUDGETS.sliceMs,
      };
    },
  };
}

export async function collectStudioExtras(runId: string): Promise<StudioTrialExtras | null> {
  const trial = trials.get(runId);
  if (trial === undefined) return null;
  try {
    const head = await trial.deps.store.headVersion(trial.projectId);
    const versions = await trial.deps.store.listVersions(trial.projectId);
    return StudioTrialExtrasSchema.parse({
      arm: trial.evalCase.arm,
      base: trial.baseRef,
      parent: trial.parentRef,
      head:
        head === null ? null : { versionId: head.id, number: head.number, specHash: head.specHash },
      versions: versions.length,
      setupRuns: trial.setupRuns,
    });
  } finally {
    forget(runId);
    for (const [slot, value] of attempts) if (value === runId) attempts.delete(slot);
  }
}

function scriptedClock(start: Date): { now: () => Date; advance: () => void } {
  let at = start.getTime();
  return {
    now: () => new Date(at),
    advance: () => {
      at += SCRIPTED_CALL_MS;
    },
  };
}

export function scriptedStudioOptions<
  T extends Pick<RunMissionOptions, "runId" | "fetchImpl" | "now">,
>(options: T): T {
  const run = scriptedRuns.get(options.runId);
  if (run === undefined) return options;
  const evalCase = run.evalCase;
  const clock = scriptedClock(options.now?.() ?? new Date());
  return {
    ...options,
    fetchImpl: options.fetchImpl ?? scriptedStudioFetch(evalCase, clock.advance, run.phase),
    now: clock.now,
    modelsConfig: armModelsConfig(SCRIPTED_STUDIO_MODELS, evalCase.arm, {}, "public-demo"),
    learnedRouting: null,
    sleep: () => Promise.resolve(),
  };
}

export function isScriptedStudioRun(runId: string): boolean {
  return scriptedRuns.has(runId);
}

export function scriptedStudioRunMission(options: RunMissionOptions): Promise<RunMissionResult> {
  return runMission(scriptedStudioOptions(options));
}

export function scriptedStudioResumeMission(options: ResumeMissionOptions) {
  return resumeMission(scriptedStudioOptions(options));
}

function renderJudgeInput(evalCase: StudioArmCase, deliverable: unknown): string {
  const view = deliverable as StudioDeliverable;
  const lines = [
    `Visitor's words: ${evalCase.change?.request ?? evalCase.brief}`,
    ...(evalCase.change === undefined ? [] : [`Original description: ${evalCase.brief}`]),
    `Built: ${view.name} (${view.archetype}, language ${view.language})`,
    `Said to be out of scope: ${view.unsupported.join("; ") || "nothing"}`,
    "",
  ];
  for (const page of view.pages) {
    lines.push(`## Page ${page.title} (${page.id})`);
    for (const block of page.blocks) {
      lines.push(
        `- ${block.type} [${block.source}${block.sample ? ", sample" : ""}]`,
        ...block.copy.slice(0, 12).map((text) => `    ${text.replace(/\s+/g, " ").slice(0, 240)}`),
      );
    }
  }
  return lines.join("\n").slice(0, 24_000);
}

export const studioMission: MissionAdapter<StudioArmCase, StudioTrialExtras | null> = {
  mission: "studio",
  title: "Studio",
  runtimeMissionId: STUDIO_MISSION_ID,
  dataset: STUDIO_DATASET,
  loadCases: (path) =>
    expandArms(path === undefined ? loadStudioDataset() : loadStudioDataset(path)),
  subject: (evalCase) =>
    `${evalCase.arm} · ${(evalCase.change?.request ?? evalCase.brief).slice(0, 70)}`,
  input: (evalCase) =>
    evalCase.change === undefined
      ? { mode: "create", brief: evalCase.brief }
      : { mode: "change", kind: evalCase.change.kind },
  runtimePrompts: ["studioBrief", "studioCompose", "studioFill", "studioFix", "studioEdit"],
  defaultTargets: { maxLatencyMs: 180_000, maxCostMicroUsd: 0, maxTokens: 250_000 },
  citedUrls: () => [],
  prepareTrial: prepareStudioTrial,
  grade({ evalCase, events, targets, extras }) {
    const { outcome, failureCode } = runOutcome(events);
    const metrics = runMetrics(events);
    const studio = gradeStudio({
      evalCase,
      events,
      extras: extras ?? undefined,
      datasets: caseDatasets(evalCase),
    });
    const checks: GradedCheck[] = [
      ...studio.checks,
      ...budgetChecks(metrics, targets).map((entry) =>
        evalCase.arm === "late" && entry.kind === "max_latency_ms"
          ? {
              ...entry,
              passed: true,
              skipped: true,
              detail: `skipped: the late arm sleeps ${String(Math.round(STUDIO_LATE.wakeAfterMs / 60_000))} min between its slices by design (${entry.detail ?? ""})`,
            }
          : entry,
      ),
      ...hygieneChecks(events, metrics),
    ];
    return {
      outcome,
      ...(failureCode === undefined ? {} : { failureCode }),
      checks,
      hardFailures: hardFailuresOf(outcome, checks),
      metrics,
      missionMetrics: studio.metrics,
      serving: servingFrom(events),
      deliverable:
        studio.spec === null
          ? null
          : studioDeliverable(studio.spec, createKitCompiler().catalogue()),
      citationsVerified: null,
    };
  },
  judge: {
    promptFile: "studio-judge.v1.md",
    criteria: STUDIO_JUDGE_CRITERIA,
    schema: rubricVerdictSchema(STUDIO_JUDGE_CRITERIA),
    render: (evalCase, deliverable) => renderJudgeInput(evalCase, deliverable),
    ready: (grade) => grade.deliverable !== null,
  },
  extras: {
    file: "studio.json",
    schema: StudioTrialExtrasSchema.nullable(),
    stores: () => ({}),
    collect: (context) => collectStudioExtras(context.events[0]?.runId ?? ""),
  },
};
