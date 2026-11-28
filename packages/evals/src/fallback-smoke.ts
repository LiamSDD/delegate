import {
  parseModelsConfig,
  ProviderHttpError,
  RateLimitedError,
  type ChainEntry,
  type ModelProvider,
  type ModelsConfig,
  type ProviderConfig,
  type RoleEntry,
  type RunEventDraft,
} from "@delegate/runtime";
import { resumeMission, runMission, type RunMissionOptions } from "@delegate/runtime/server";
import { TEST_MODELS_CONFIG, type ScriptedProvider } from "@delegate/runtime/testing";

import { type EvalMission } from "./missions";
import { isScriptedStudioRun, scriptedStudioOptions } from "./missions/studio";
import { type RunEvalDeps, type RunEvalOptions, runEval } from "./runner";
import { type SmokeLine, smokeCase } from "./smoke";
import { scriptedRunMission } from "./testing/mission-fixtures";
import { repoFixtureEvents } from "./testing/repo-fixture";
import { fixtureDraftsFor, scriptedEvalDeps } from "./testing/scripted-deps";

export const FALLBACK_GONE_PROVIDER = "fallback-gone";
export const FALLBACK_BUSY_PROVIDER = "fallback-busy";
const GONE_BASE_URL = "https://gone.fallback.test/v1";
const BUSY_BASE_URL = "https://busy.fallback.test/v1";
const SCRIPTED_BASE_URL = "https://scripted.test/v1";

export const FALLBACK_MISSIONS: readonly EvalMission[] = ["repo", "studio"];
export const FALLBACK_SKIPPED_NOTE =
  "xray, audit, build and goal smoke fixtures are scripted event logs that make no model call, so they are not counted";

const ROLES = ["planner", "worker", "fast"] as const;

function failingProvider(id: string, baseUrl: string, dataPolicy: string): ProviderConfig {
  return {
    id,
    kind: "openai-compatible",
    baseUrl,
    keyless: true,
    terms: "public-demo-ok",
    maxClassification: "public",
    dataPolicy,
  };
}

function leader(provider: string, model: string, next: RoleEntry | undefined): RoleEntry {
  return {
    provider,
    model,
    contextWindow: next?.contextWindow ?? 32_000,
    supportsTools: true,
    ...(next?.quirks === undefined ? {} : { quirks: next.quirks }),
    ...(next?.reasoningEffort === undefined ? {} : { reasoningEffort: next.reasoningEffort }),
    ...(next?.maxOutputTokens === undefined ? {} : { maxOutputTokens: next.maxOutputTokens }),
  };
}

export function withFailingLeaders(config: ModelsConfig): ModelsConfig {
  const roles = Object.fromEntries(
    ROLES.map((role) => {
      const next = config.roles[role][0];
      return [
        role,
        [
          leader(FALLBACK_GONE_PROVIDER, `gone-${role}`, next),
          leader(FALLBACK_BUSY_PROVIDER, `busy-${role}`, next),
          ...config.roles[role],
        ],
      ];
    }),
  );
  return parseModelsConfig({
    ...config,
    providers: [
      failingProvider(
        FALLBACK_GONE_PROVIDER,
        GONE_BASE_URL,
        "Injected failure for the fallback smoke: answers 410.",
      ),
      failingProvider(
        FALLBACK_BUSY_PROVIDER,
        BUSY_BASE_URL,
        "Injected failure for the fallback smoke: answers 429 once, then like the next entry.",
      ),
      ...config.providers,
    ],
    roles,
  });
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}

export function failingFetch(inner: typeof fetch, forwardBase: string): typeof fetch {
  let busyAnswered = false;
  return (input, init) => {
    const url = urlOf(input);
    if (url.startsWith(GONE_BASE_URL))
      return Promise.resolve(Response.json({ error: { message: "model gone" } }, { status: 410 }));
    if (url.startsWith(BUSY_BASE_URL)) {
      if (!busyAnswered) {
        busyAnswered = true;
        return Promise.resolve(Response.json({ error: { message: "busy" } }, { status: 429 }));
      }
      return inner(`${forwardBase}${url.slice(BUSY_BASE_URL.length)}`, init);
    }
    return inner(input, init);
  };
}

function failingProviders(scripted: ScriptedProvider): (entry: ChainEntry) => ModelProvider {
  let busyAnswered = false;
  return (entry) => {
    if (entry.provider.id === FALLBACK_GONE_PROVIDER)
      return {
        id: FALLBACK_GONE_PROVIDER,
        stream: () => {
          throw new ProviderHttpError(FALLBACK_GONE_PROVIDER, 410, "model gone");
        },
      };
    if (entry.provider.id === FALLBACK_BUSY_PROVIDER)
      return {
        id: FALLBACK_BUSY_PROVIDER,
        stream: (request, options) => {
          if (!busyAnswered) {
            busyAnswered = true;
            throw new RateLimitedError(FALLBACK_BUSY_PROVIDER);
          }
          return scripted.stream(request, options);
        },
      };
    return scripted;
  };
}

function injectStudio<T extends Pick<RunMissionOptions, "fetchImpl" | "modelsConfig">>(
  options: T,
): T {
  const inner: typeof fetch = options.fetchImpl ?? (() => Promise.reject(new Error("no fetch")));
  return {
    ...options,
    fetchImpl: failingFetch(inner, SCRIPTED_BASE_URL),
    modelsConfig: withFailingLeaders(parseModelsConfig(options.modelsConfig)),
  };
}

function fallbackDeps(): RunEvalDeps {
  const base = scriptedEvalDeps();
  const fixtures = scriptedRunMission(async (options) => {
    if (options.missionId !== "repo-xray") return fixtureDraftsFor(options);
    const input = options.input as { url?: unknown };
    const events = await repoFixtureEvents(String(input.url), (scripted) => ({
      config: withFailingLeaders(TEST_MODELS_CONFIG),
      createProvider: failingProviders(scripted),
    }));
    return events.map(({ seq: _seq, at: _at, runId: _runId, ...draft }) => draft);
  });
  return {
    ...base,
    runMission: (options) =>
      isScriptedStudioRun(options.runId)
        ? runMission(injectStudio(scriptedStudioOptions(options)))
        : fixtures(options),
    resumeMission: (options) =>
      isScriptedStudioRun(options.runId)
        ? resumeMission(injectStudio(scriptedStudioOptions(options)))
        : Promise.reject(new Error(`No scripted resume for run ${options.runId}`)),
  };
}

function recording(deps: RunEvalDeps, sink: RunEventDraft[]): RunEvalDeps {
  const record =
    (emit: RunMissionOptions["emit"]): RunMissionOptions["emit"] =>
    async (event) => {
      sink.push(event);
      await emit(event);
    };
  const resume = deps.resumeMission;
  return {
    ...deps,
    runMission: (options) => deps.runMission({ ...options, emit: record(options.emit) }),
    ...(resume === undefined
      ? {}
      : {
          resumeMission: (options: Parameters<typeof resume>[0]) =>
            resume({ ...options, emit: record(options.emit) }),
        }),
  };
}

function count(events: readonly RunEventDraft[], match: (event: RunEventDraft) => boolean) {
  return events.filter(match).length;
}

function payloadOf(event: RunEventDraft): Record<string, unknown> {
  return event.payload;
}

const isDefaultPlan = (event: RunEventDraft) =>
  (event.type === "plan.proposed" || event.type === "plan.revised") &&
  payloadOf(event).source === "default";
const isDefaultUnit = (event: RunEventDraft) =>
  (event.type === "studio.unit.settled" || event.type === "studio.code.unit.settled") &&
  payloadOf(event).source === "default";
const isFailedStep = (event: RunEventDraft) =>
  event.type === "step.completed" && payloadOf(event).outcome === "failed";

const isArtifact = (event: RunEventDraft) =>
  event.type === "artifact.created" || event.type === "artifact.updated";

function artifacts(events: readonly RunEventDraft[]): string {
  return JSON.stringify(
    events.filter(isArtifact).map((event) => {
      const payload = payloadOf(event);
      return [event.type, payload.kind, payload.content];
    }),
  );
}

export function fallbackProblems(
  baseline: readonly RunEventDraft[],
  replay: readonly RunEventDraft[],
): string[] {
  const problems: string[] = [];
  if (count(replay, (event) => event.type === "model.fallback") === 0)
    problems.push("no model.fallback event");
  if (count(replay, (event) => event.type === "run.completed") === 0)
    problems.push("the mission did not complete");
  if (count(replay, isDefaultPlan) > count(baseline, isDefaultPlan))
    problems.push("a plan settled from the default because of the injected failures");
  const defaultUnits = count(replay, isDefaultUnit) - count(baseline, isDefaultUnit);
  if (defaultUnits > 0)
    problems.push(
      `${String(defaultUnits)} unit(s) settled from a default because of the injected failures`,
    );
  const failedSteps = count(replay, isFailedStep) - count(baseline, isFailedStep);
  if (failedSteps > 0)
    problems.push(
      `${String(failedSteps)} step(s) failed that did not fail without the injected failures`,
    );
  if (artifacts(replay) !== artifacts(baseline))
    problems.push("artifacts differ from the run without failures");
  return problems;
}

function smokeOptions(mission: EvalMission, resultsDir: string): RunEvalOptions {
  return {
    mission,
    trials: 1,
    caseIds: [smokeCase(mission)],
    audience: "public-demo",
    offline: false,
    concurrency: 1,
    baseline: false,
    judge: true,
    resultsDir,
    threshold: 0.05,
  };
}

export async function runFallbackSmoke(resultsDir: string): Promise<SmokeLine[]> {
  const lines: SmokeLine[] = [];
  for (const mission of FALLBACK_MISSIONS) {
    const options = smokeOptions(mission, resultsDir);
    const caseId = options.caseIds?.[0] ?? "";
    const baseline: RunEventDraft[] = [];
    const replay: RunEventDraft[] = [];
    try {
      await runEval(options, recording(scriptedEvalDeps(), baseline));
      await runEval(options, recording(fallbackDeps(), replay));
      const problems = fallbackProblems(baseline, replay);
      const fallbacks = count(replay, (event) => event.type === "model.fallback");
      lines.push({
        mission,
        caseId,
        ok: problems.length === 0,
        detail:
          problems.length === 0
            ? `completed through ${String(fallbacks)} model.fallback events with the same ${String(count(baseline, isArtifact))} artifact event(s) as the run without failures`
            : `${problems.join("; ")} (${String(fallbacks)} model.fallback events)`,
      });
    } catch (error) {
      lines.push({
        mission,
        caseId,
        ok: false,
        detail: `${error instanceof Error ? error.message.slice(0, 300) : "failed"} (model.fallback not reached)`,
      });
    }
  }
  return lines;
}
