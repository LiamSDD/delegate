import { type StudioInput } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { type RunByok } from "../../byok";
import { type RunEventDraft } from "../../events";
import { loadProviderCatalog, modelParameters } from "../../providers/catalog";
import { type EffortLevel } from "../../providers/types";
import { runMission } from "../../server";
import { TEST_MODELS_CONFIG } from "../../testing/fakes";
import {
  STUDIO_TEST_NOW,
  createStudioProject,
  scriptedFetch,
  studioTurn,
  type StudioProjectFixture,
} from "./testing/fixtures";

const CREDENTIAL = "66666666-6666-4666-8666-000000000001";
const WORKSPACE = "00000000-0000-4000-8000-000000000001";

function pickedModel(): { providerId: string; model: string; host: string; effort: EffortLevel } {
  const catalog = loadProviderCatalog();
  for (const provider of catalog.providers) {
    if (provider.adapter !== "openai-compatible" || provider.baseUrl.includes("{")) continue;
    for (const model of provider.defaultModels) {
      const setting = modelParameters(provider, model.id).effort;
      const effort = setting?.levels.find((level) => level !== setting.default);
      if (effort !== undefined)
        return {
          providerId: provider.id,
          model: model.id,
          host: new URL(provider.baseUrl).host,
          effort,
        };
    }
  }
  throw new Error("The catalogue lists no OpenAI-compatible model with an effort setting");
}

const PICKED = pickedModel();

function chosen(fallbackToFree: boolean): RunByok {
  const entry = {
    credentialId: CREDENTIAL,
    model: PICKED.model,
    contextWindow: 128_000,
    supportsTools: true,
    price: null,
    effort: PICKED.effort,
  };
  return {
    credentials: [
      {
        credentialId: CREDENTIAL,
        providerId: PICKED.providerId,
        values: { apiKey: ["visitor-", "test-", "key"].join("") },
      },
    ],
    roles: { planner: [entry], worker: [entry], fast: [entry] },
    fallbackToFree,
    caps: { runMicroUsd: 2_000_000, monthRemainingMicroUsd: 20_000_000, unpricedTokens: 300_000 },
  };
}

interface Sent {
  host: string;
  model: unknown;
  effort: unknown;
}

async function build(fixture: StudioProjectFixture, input: StudioInput, byok?: RunByok) {
  const turn = studioTurn();
  const scripted = scriptedFetch(turn);
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = (target, init) => {
    const url = new URL(target instanceof Request ? target.url : String(target));
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
      string,
      unknown
    >;
    sent.push({ host: url.host, model: body.model, effort: body.reasoning_effort });
    return scripted.fetchImpl(`https://fake.test${url.pathname}`, init);
  };
  const result = await runMission({
    runId: fixture.runId,
    missionId: "studio",
    input,
    context: { audience: "public-demo", classification: "public" },
    env: {},
    modelsConfig: TEST_MODELS_CONFIG,
    learnedRouting: null,
    studio: fixture.deps,
    now: () => new Date(STUDIO_TEST_NOW),
    sleep: () => Promise.resolve(),
    workspaceId: WORKSPACE,
    fetchImpl,
    emit: (draft: RunEventDraft) => {
      fixture.append(draft);
      return Promise.resolve();
    },
    ...(byok === undefined ? {} : { byok }),
  });
  return { status: result.status, sent };
}

describe("a Studio build with the model chosen in the picker", () => {
  it("sends every builder call to the chosen model with the chosen effort", async () => {
    const fixture = await createStudioProject();
    const run = await build(fixture, fixture.input, chosen(false));
    expect(run.status).toBe("completed");
    expect(run.sent.length).toBeGreaterThan(0);
    expect(run.sent).toEqual(
      run.sent.map(() => ({ host: PICKED.host, model: PICKED.model, effort: PICKED.effort })),
    );
  });

  it("sends a change request to the chosen model with the chosen effort", async () => {
    const fixture = await createStudioProject({ guest: false });
    await build(fixture, fixture.input);
    const head = await fixture.deps.store.headVersion(fixture.input.projectId);
    if (head === null) throw new Error("no version 1");
    const runId = "44444444-4444-4444-8444-000000000002";
    fixture.deps.memory.registerRun(runId);
    const change = await build(
      { ...fixture, runId },
      {
        mode: "change",
        projectId: fixture.input.projectId,
        parentVersionId: head.id,
        request: "Make the opening friendlier",
      },
      chosen(true),
    );
    expect(change.status).toBe("completed");
    expect(change.sent.length).toBeGreaterThan(0);
    expect(change.sent[0]).toEqual({
      host: PICKED.host,
      model: PICKED.model,
      effort: PICKED.effort,
    });
    expect(change.sent.every((call) => call.host === PICKED.host)).toBe(true);
  });

  it("uses only the free chain when free models are selected", async () => {
    const fixture = await createStudioProject();
    const run = await build(fixture, fixture.input);
    expect(run.status).toBe("completed");
    expect(run.sent.length).toBeGreaterThan(0);
    expect(run.sent.every((call) => call.host === "fake.test")).toBe(true);
    expect(run.sent.some((call) => call.model === PICKED.model)).toBe(false);
    expect(run.sent.every((call) => call.effort === undefined)).toBe(true);
  });
});
