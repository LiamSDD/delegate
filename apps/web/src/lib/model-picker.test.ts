import { catalogProvider, loadProviderCatalog } from "@delegate/runtime";
import { describe, expect, it } from "vitest";

import {
  applyBody,
  chooseModelBody,
  credentialForProvider,
  currentChoice,
  effortBody,
  effortOptions,
  freeModelsBody,
  moreModelGroups,
  PickerOverviewSchema,
  readyGroups,
  triggerLabel,
  type PickerOverview,
} from "./model-picker";

const catalog = loadProviderCatalog();
const CLAUDE = "11111111-1111-4111-8111-111111111111";
const GPT = "22222222-2222-4222-8222-222222222222";
const MISTRAL = "33333333-3333-4333-8333-333333333333";

const credential = (id: string, providerId: string, lastStatus: string | null = "valid") => ({
  id,
  providerId,
  label: providerId,
  keyTail: "AbCd",
  expiresAt: null,
  lastStatus: lastStatus as PickerOverview["credentials"][number]["lastStatus"],
});

const settings = {
  fallbackToFree: true,
  useFreeModels: false,
  runCapUsd: 3,
  monthCapUsd: 30,
  unpricedTokenCap: 200_000,
  monthSpentUsd: 1,
};

function overview(partial: Partial<PickerOverview> = {}): PickerOverview {
  return {
    credentials: [credential(CLAUDE, "anthropic")],
    roles: { planner: [], worker: [], fast: [] },
    settings,
    ...partial,
  };
}

const everyRole = (
  credentialId: string,
  model: string,
  effort: PickerOverview["roles"]["worker"][number]["effort"] = null,
) => {
  const entry = { credentialId, model, effort };
  return { planner: [entry], worker: [entry], fast: [entry] };
};

describe("ready models", () => {
  it("lists each saved key's catalogue models with display names and number shortcuts", () => {
    const groups = readyGroups(overview(), catalog);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.providerName).toBe("Anthropic");
    expect(groups[0]?.models.map((model) => [model.displayName, model.shortcut])).toEqual([
      ["Claude Fable 5.2", 1],
      ["Claude Opus 5.5", 2],
      ["Claude Sonnet 5.5", 3],
      ["Claude Haiku 5.5", 4],
    ]);
  });

  it("keeps catalogue order whatever is chosen and adds an unknown assigned id last", () => {
    const sonnet = readyGroups(
      overview({ roles: everyRole(CLAUDE, "claude-sonnet-5-5") }),
      catalog,
    );
    expect(sonnet[0]?.models.map((model) => model.shortcut)).toEqual([1, 2, 3, 4]);
    expect(sonnet[0]?.models[2]?.displayName).toBe("Claude Sonnet 5.5");
    const groups = readyGroups(
      overview({ roles: everyRole(CLAUDE, "claude-next-unreleased") }),
      catalog,
    );
    expect(groups[0]?.models[4]).toMatchObject({
      model: "claude-next-unreleased",
      displayName: "claude-next-unreleased",
      shortcut: 5,
    });
    expect(groups[0]?.models).toHaveLength(5);
  });

  it("numbers across keys and stops at nine", () => {
    const groups = readyGroups(
      overview({
        credentials: [
          credential(CLAUDE, "anthropic"),
          credential(GPT, "openai"),
          credential(MISTRAL, "mistral"),
        ],
      }),
      catalog,
    );
    const shortcuts = groups.flatMap((group) => group.models.map((model) => model.shortcut));
    expect(shortcuts).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, null]);
  });

  it("flags a key whose last check failed", () => {
    const [group] = readyGroups(
      overview({ credentials: [credential(GPT, "openai", "no_credit")] }),
      catalog,
    );
    expect(group).toMatchObject({ failed: true, statusText: "no credit" });
    const [fine] = readyGroups(overview(), catalog);
    expect(fine).toMatchObject({ failed: false, statusText: null });
  });
});

describe("current choice and trigger label", () => {
  it("is the free models with no assignment, or when the switch is on", () => {
    expect(currentChoice(overview(), catalog).kind).toBe("free");
    expect(
      currentChoice(
        overview({
          roles: everyRole(CLAUDE, "claude-opus-5-5"),
          settings: { ...settings, useFreeModels: true },
        }),
        catalog,
      ).kind,
    ).toBe("free");
    expect(triggerLabel(currentChoice(overview(), catalog))).toBe("Free models");
  });

  it("shows the model and its effort, falling back to the model's default effort", () => {
    const stored = currentChoice(
      overview({ roles: everyRole(CLAUDE, "claude-opus-5-5", "high") }),
      catalog,
    );
    expect(triggerLabel(stored)).toBe("Claude Opus 5.5 · High");
    const unset = currentChoice(overview({ roles: everyRole(CLAUDE, "claude-opus-5-5") }), catalog);
    expect(triggerLabel(unset)).toBe("Claude Opus 5.5 · Medium");
    const noEffort = currentChoice(
      overview({
        credentials: [credential(MISTRAL, "mistral")],
        roles: everyRole(MISTRAL, "mistral-large-latest"),
      }),
      catalog,
    );
    expect(triggerLabel(noEffort)).toBe("Mistral Large");
  });

  it("uses the worker model and says when roles differ", () => {
    const choice = currentChoice(
      overview({
        roles: {
          planner: [{ credentialId: CLAUDE, model: "claude-fable-5-2", effort: null }],
          worker: [{ credentialId: CLAUDE, model: "claude-sonnet-5-5", effort: null }],
          fast: [],
        },
      }),
      catalog,
    );
    expect(choice).toMatchObject({ kind: "model", model: "claude-sonnet-5-5", mixed: true });
    expect(
      currentChoice(overview({ roles: everyRole(CLAUDE, "claude-sonnet-5-5") }), catalog),
    ).toMatchObject({ mixed: false });
  });

  it("is the free models when the assigned key is gone", () => {
    expect(
      currentChoice(
        overview({ credentials: [], roles: everyRole(CLAUDE, "claude-opus-5-5") }),
        catalog,
      ).kind,
    ).toBe("free");
  });
});

describe("effort options", () => {
  it("lists exactly the levels the model takes and marks its default", () => {
    const opus = currentChoice(overview({ roles: everyRole(CLAUDE, "claude-opus-5-5") }), catalog);
    expect(
      effortOptions(opus).map((option) => [option.label, option.isDefault, option.checked]),
    ).toEqual([
      ["Low", false, false],
      ["Medium", true, true],
      ["High", false, false],
      ["Extra high", false, false],
      ["Max", false, false],
    ]);
    const gpt = currentChoice(
      overview({
        credentials: [credential(GPT, "openai")],
        roles: everyRole(GPT, "gpt-6.2-astra", "high"),
      }),
      catalog,
    );
    expect(effortOptions(gpt).map((option) => [option.level, option.checked])).toEqual([
      ["low", false],
      ["medium", false],
      ["high", true],
    ]);
    expect(effortOptions(currentChoice(overview(), catalog))).toEqual([]);
  });
});

describe("request bodies", () => {
  it("choosing a model sets every role in one body and turns the free switch off", () => {
    const body = chooseModelBody(
      overview({ settings: { ...settings, useFreeModels: true } }),
      catalog,
      { credentialId: CLAUDE, model: "claude-sonnet-5-5" },
    );
    expect(body).toEqual({
      roles: everyRole(CLAUDE, "claude-sonnet-5-5"),
      fallbackToFree: true,
      useFreeModels: false,
      runCapUsd: 3,
      monthCapUsd: 30,
      unpricedTokenCap: 200_000,
    });
  });

  it("keeps the chosen effort when the next model takes it and drops it when not", () => {
    const current = overview({
      credentials: [credential(CLAUDE, "anthropic"), credential(GPT, "openai")],
      roles: everyRole(CLAUDE, "claude-opus-5-5", "xhigh"),
    });
    expect(
      chooseModelBody(current, catalog, { credentialId: CLAUDE, model: "claude-haiku-5-5" }).roles
        .worker,
    ).toEqual([{ credentialId: CLAUDE, model: "claude-haiku-5-5", effort: "xhigh" }]);
    expect(
      chooseModelBody(current, catalog, { credentialId: GPT, model: "gpt-6.2-astra" }).roles.fast,
    ).toEqual([{ credentialId: GPT, model: "gpt-6.2-astra", effort: null }]);
  });

  it("the free switch keeps every saved choice and uses defaults when nothing was saved", () => {
    const roles = everyRole(CLAUDE, "claude-opus-5-5", "low");
    expect(freeModelsBody(overview({ roles }))).toMatchObject({ roles, useFreeModels: true });
    expect(freeModelsBody(overview({ settings: null }))).toEqual({
      roles: { planner: [], worker: [], fast: [] },
      fallbackToFree: false,
      useFreeModels: true,
      runCapUsd: 2,
      monthCapUsd: 20,
      unpricedTokenCap: 300_000,
    });
  });

  it("the free switch and an effort change carry each entry's context window and tools switch", () => {
    const tuned = {
      credentialId: GPT,
      model: "my-tuned-model",
      effort: null,
      contextWindow: 32_000,
      supportsTools: false,
    };
    const plain = { ...tuned, model: "gpt-6.2-astra", contextWindow: null, supportsTools: true };
    const current = overview({
      credentials: [credential(GPT, "openai")],
      roles: { planner: [plain], worker: [tuned], fast: [tuned] },
    });
    expect(freeModelsBody(current).roles).toEqual(current.roles);
    const low = effortBody(current, currentChoice(current, catalog), "low").roles;
    expect(low.worker).toEqual([{ ...tuned, effort: "low" }]);
    expect(low.planner).toEqual([plain]);
  });

  it("choosing the same model again keeps its settings, and another model drops them", () => {
    const tuned = {
      credentialId: GPT,
      model: "my-tuned-model",
      effort: null,
      contextWindow: 32_000,
      supportsTools: false,
    };
    const current = overview({
      credentials: [credential(GPT, "openai")],
      roles: { planner: [], worker: [tuned], fast: [] },
      settings: { ...settings, useFreeModels: true },
    });
    const same = chooseModelBody(current, catalog, { credentialId: GPT, model: tuned.model });
    expect(same.roles).toEqual({ planner: [tuned], worker: [tuned], fast: [tuned] });
    const other = chooseModelBody(current, catalog, { credentialId: GPT, model: "gpt-6.2-astra" });
    expect(other.roles.worker).toEqual([
      { credentialId: GPT, model: "gpt-6.2-astra", effort: null },
    ]);
  });

  it("an effort applies to every entry of the current model and nothing else", () => {
    const current = overview({
      roles: {
        planner: [{ credentialId: CLAUDE, model: "claude-fable-5-2", effort: null }],
        worker: [{ credentialId: CLAUDE, model: "claude-opus-5-5", effort: null }],
        fast: [{ credentialId: CLAUDE, model: "claude-opus-5-5", effort: "low" }],
      },
    });
    const body = effortBody(current, currentChoice(current, catalog), "max");
    expect(body.roles).toEqual({
      planner: [{ credentialId: CLAUDE, model: "claude-fable-5-2", effort: null }],
      worker: [{ credentialId: CLAUDE, model: "claude-opus-5-5", effort: "max" }],
      fast: [{ credentialId: CLAUDE, model: "claude-opus-5-5", effort: "max" }],
    });
    expect(body.useFreeModels).toBe(false);
  });
});

describe("more models", () => {
  it("lists every catalogue provider with its default models, popular ones first", () => {
    const groups = moreModelGroups(catalog);
    expect(groups).toHaveLength(catalog.providers.length);
    expect(groups[0]?.provider.id).toBe("anthropic");
    expect(groups[1]?.provider.id).toBe("openai");
    expect(groups.find((group) => group.provider.id === "openrouter")?.models).toEqual([]);
    expect(groups[0]?.models.map((model) => model.displayName)).toContain("Claude Opus 5.5");
  });

  it("finds the key to use for a provider, preferring one that works", () => {
    const current = overview({
      credentials: [
        credential(CLAUDE, "anthropic", "invalid"),
        credential(GPT, "anthropic", "valid"),
      ],
    });
    expect(credentialForProvider(current, "anthropic")?.id).toBe(GPT);
    expect(credentialForProvider(current, "openai")).toBeUndefined();
    expect(
      credentialForProvider(
        overview({ credentials: [credential(CLAUDE, "anthropic", "invalid")] }),
        "anthropic",
      )?.id,
    ).toBe(CLAUDE);
    expect(catalogProvider(catalog, "anthropic").name).toBe("Anthropic");
  });
});

describe("route answers", () => {
  it("reads the overview the settings route returns and refuses an unknown effort", () => {
    const answer = {
      credentials: [
        {
          ...credential(CLAUDE, "anthropic"),
          fieldNames: ["apiKey"],
          createdAt: "2026-11-28T10:00:00.000Z",
        },
      ],
      roles: everyRole(CLAUDE, "claude-opus-5-5", "high"),
      settings: null,
    };
    expect(PickerOverviewSchema.parse(answer).roles.worker[0]?.effort).toBe("high");
    expect(
      PickerOverviewSchema.parse({
        ...answer,
        roles: { planner: [], worker: [{ credentialId: CLAUDE, model: "m" }], fast: [] },
      }).roles.worker[0]?.effort,
    ).toBeNull();
    expect(() =>
      PickerOverviewSchema.parse({ ...answer, roles: everyRole(CLAUDE, "m", "turbo" as never) }),
    ).toThrow();
  });

  it("reads each entry's context window and tools switch, and an older answer without them", () => {
    const tuned = { credentialId: CLAUDE, model: "m", effort: null, contextWindow: 32_000 };
    const parsed = PickerOverviewSchema.parse({
      credentials: [],
      roles: {
        planner: [{ ...tuned, contextWindow: null, supportsTools: true }],
        worker: [{ ...tuned, supportsTools: false }],
        fast: [{ credentialId: CLAUDE, model: "m" }],
      },
      settings: null,
    });
    expect(parsed.roles.planner[0]).toMatchObject({ contextWindow: null, supportsTools: true });
    expect(parsed.roles.worker[0]).toMatchObject({ contextWindow: 32_000, supportsTools: false });
    expect(parsed.roles.fast[0]).toEqual({ credentialId: CLAUDE, model: "m", effort: null });
  });

  it("applyBody predicts the overview the PUT returns, so the switch is instant", () => {
    const before = overview({ settings: null });
    const body = chooseModelBody(before, catalog, {
      credentialId: CLAUDE,
      model: "claude-opus-5-5",
    });
    const after = applyBody(before, body);
    expect(after.roles).toEqual(body.roles);
    expect(after.settings).toMatchObject({ useFreeModels: false, runCapUsd: 2, monthSpentUsd: 0 });
    expect(currentChoice(after, catalog)).toMatchObject({
      kind: "model",
      model: "claude-opus-5-5",
    });
    expect(currentChoice(applyBody(after, freeModelsBody(after)), catalog).kind).toBe("free");
  });
});
