import { randomBytes } from "node:crypto";

import { loadProviderCatalog, modelParameters, type EffortLevel } from "@delegate/runtime";
import type { RunMissionOptions, RunMissionResult } from "@delegate/runtime/server";
import { type StudioInput } from "@delegate/studio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  chooseModelBody,
  currentChoice,
  effortBody,
  freeModelsBody,
  PickerOverviewSchema,
  type PickerRequestBody,
} from "@/lib/model-picker";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import {
  loadRunCredentials,
  modelsOverview,
  saveCredential,
  saveModelSettings,
  type StoreDeps,
} from "../model-credentials";
import { RoleAssignmentsRequestSchema } from "../model-settings-api";
import { createRuntimeRunner, loadRepoPrompts } from "../runtime-runner";
import { createSecretBox } from "../secrets";
import { studioSession, type StudioSession } from "./http";
import { startStudioRun } from "./start-run";
import { studioTestDeps, studioTestRequest } from "./testing";

const NOW = new Date("2026-11-28T10:00:00Z");
const PROJECT = "11111111-1111-4111-8111-111111111111";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

function pickedModel(): { model: string; effort: EffortLevel } {
  const anthropic = loadProviderCatalog().providers.find((provider) => provider.id === "anthropic");
  for (const model of anthropic?.defaultModels ?? []) {
    if (anthropic === undefined) break;
    const setting = modelParameters(anthropic, model.id).effort;
    const effort = setting?.levels.find((level) => level !== setting.default);
    if (effort !== undefined) return { model: model.id, effort };
  }
  throw new Error("The catalogue lists no Claude model with an effort setting");
}

const PICKED = pickedModel();

function store(): StoreDeps {
  return {
    app,
    box: createSecretBox(randomBytes(32)),
    fetchImpl: () => Promise.resolve(new Response(JSON.stringify({ data: [] }))),
    now: () => NOW,
  };
}

async function picker(deps: StoreDeps, studio: StudioSession) {
  return PickerOverviewSchema.parse(await modelsOverview(deps, studio.session, NOW));
}

async function save(deps: StoreDeps, studio: StudioSession, body: PickerRequestBody) {
  await saveModelSettings(deps, studio.session, RoleAssignmentsRequestSchema.parse(body));
}

async function setup() {
  const studio = await studioSession(
    studioTestRequest("/api/studio/projects", { method: "POST" }),
    studioTestDeps(app),
    { write: true },
  );
  if (studio instanceof Response) throw new Error("expected a session");
  const deps = store();
  const { summary } = await saveCredential(deps, {
    workspaceId: studio.session.workspaceId,
    actorId: studio.session.userId,
    providerId: "anthropic",
    label: "Claude",
    values: { apiKey: ["sk-ant-api03-", "z".repeat(12)].join("") },
  });
  const catalog = loadProviderCatalog();
  await save(
    deps,
    studio,
    chooseModelBody(await picker(deps, studio), catalog, {
      credentialId: summary.id,
      model: PICKED.model,
    }),
  );
  const chosen = await picker(deps, studio);
  await save(deps, studio, effortBody(chosen, currentChoice(chosen, catalog), PICKED.effort));
  return { studio, deps };
}

async function studioRun(deps: StoreDeps, studio: StudioSession, input: StudioInput) {
  const calls: RunMissionOptions[] = [];
  const runMission = async (options: RunMissionOptions): Promise<RunMissionResult> => {
    calls.push(options);
    await options.emit({ runId: options.runId, type: "run.completed", payload: { summary: "ok" } });
    return { status: "completed" };
  };
  const runner = createRuntimeRunner({
    env: {},
    flags: { byok: true },
    runMission,
    loadPrompts: loadRepoPrompts,
    byok: (scope) => loadRunCredentials(deps, scope, NOW),
  });
  const wired = studioTestDeps(app, runner);
  const started = await startStudioRun(studio, { missionId: "studio", input }, wired);
  if (!started.ok) throw new Error("expected the run to start");
  await Promise.all(wired.tasks.map((task) => task()));
  const [call] = calls;
  if (call === undefined) throw new Error("the mission was not run");
  return call;
}

const CREATE: StudioInput = {
  mode: "create",
  projectId: PROJECT,
  scaffoldVersionId: "22222222-2222-4222-8222-222222222222",
  brief: "A habit tracker",
};

const CHANGE: StudioInput = {
  mode: "change",
  projectId: PROJECT,
  parentVersionId: "33333333-3333-4333-8333-333333333333",
  request: "Add a dark theme",
};

describe("the model chosen in the picker drives Studio", () => {
  it("runs a Studio build on the chosen model and effort for every role", async () => {
    const { studio, deps } = await setup();
    const call = await studioRun(deps, studio, CREATE);
    expect(call.missionId).toBe("studio");
    for (const role of ["planner", "worker", "fast"] as const)
      expect(call.byok?.roles[role]).toEqual([
        expect.objectContaining({ model: PICKED.model, effort: PICKED.effort }),
      ]);
  });

  it("runs a change request on the chosen model and effort", async () => {
    const { studio, deps } = await setup();
    const call = await studioRun(deps, studio, CHANGE);
    expect(call.input).toMatchObject({ mode: "change", request: "Add a dark theme" });
    expect(call.byok?.roles.worker[0]).toMatchObject({
      model: PICKED.model,
      effort: PICKED.effort,
    });
  });

  it("runs on the free chain once free models are picked", async () => {
    const { studio, deps } = await setup();
    await save(deps, studio, freeModelsBody(await picker(deps, studio)));
    const call = await studioRun(deps, studio, CHANGE);
    expect(call.byok).toBeUndefined();
  });
});
