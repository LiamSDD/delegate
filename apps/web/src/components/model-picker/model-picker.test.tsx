import { loadProviderCatalog } from "@delegate/runtime";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { MissionInput } from "@/components/mission-input";
import { StudioHome } from "@/components/studio/studio-home";
import { ChangeComposer } from "@/components/studio/thread-panel";
import { CodeTierEntry } from "@/components/studio-code/code-tier-entry";
import { isByokEnabled } from "@/flags";
import { type PickerOverview } from "@/lib/model-picker";
import { FIXTURE_NOW, projectFixture } from "@/lib/studio/testing/fixtures";
import { changeGate, versionAllowance } from "@/lib/studio/workbench-model";

import { ModelMenu, type PickerActions, type PickerView } from "./model-menu";
import { ModelPicker } from "./model-picker";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
}));

const catalog = loadProviderCatalog();
const CLAUDE = "11111111-1111-4111-8111-111111111111";
const GPT = "22222222-2222-4222-8222-222222222222";

const credential = (id: string, providerId: string, lastStatus: "valid" | "invalid" = "valid") => ({
  id,
  providerId,
  label: providerId === "anthropic" ? "Claude" : "Work",
  keyTail: "AbCd",
  expiresAt: null,
  lastStatus,
});

const everyRole = (credentialId: string, model: string, effort: "high" | null = null) => {
  const entry = { credentialId, model, effort };
  return { planner: [entry], worker: [entry], fast: [entry] };
};

const withClaude: PickerOverview = {
  credentials: [credential(CLAUDE, "anthropic")],
  roles: everyRole(CLAUDE, "claude-opus-5-5", "high"),
  settings: null,
};

const noKeys: PickerOverview = {
  credentials: [],
  roles: { planner: [], worker: [], fast: [] },
  settings: null,
};

const render = (initial: PickerOverview | undefined, view?: PickerView) =>
  renderToStaticMarkup(
    createElement(ModelPicker, {
      ...(initial === undefined ? {} : { initial }),
      ...(view === undefined ? {} : { defaultOpen: true, defaultView: view }),
    }),
  );

const count = (html: string, text: string) => html.split(text).length - 1;

describe("model picker trigger", () => {
  it("names the current model and effort and opens a menu", () => {
    const html = render(withClaude);
    expect(html).toContain("Claude Opus 5.5 · High");
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Model: Claude Opus 5.5 · High"');
    expect(html).not.toContain('role="menu"');
  });

  it("says it is loading until the models arrive", () => {
    const html = render(undefined);
    expect(html).toContain("Loading models");
    expect(html).toContain('aria-busy="true"');
  });

  it("says Free models when no model is chosen", () => {
    expect(render(noKeys)).toContain("Free models");
  });
});

describe("model picker menu", () => {
  it("lists ready models first with a check, number shortcuts, then the other entries", () => {
    const html = render(withClaude, { name: "main" });
    expect(html).toContain('role="menu"');
    expect(count(html, 'role="menuitemradio"')).toBe(5);
    expect(count(html, 'aria-checked="true"')).toBe(1);
    expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Claude Opus 5\.5/);
    for (const shortcut of [1, 2, 3, 4, 5])
      expect(html).toContain(`data-shortcut="${String(shortcut)}"`);
    expect(html.indexOf("Claude Fable 5.2")).toBeLessThan(html.indexOf("Free models"));
    expect(html).toContain("Effort");
    expect(html).toContain("High");
    expect(html).toContain("More models");
    expect(html).toContain('href="/settings/models"');
    expect(html).toContain("Manage models…");
  });

  it("with no keys offers only the free models, More models and Manage models", () => {
    const html = render(noKeys, { name: "main" });
    expect(html).toContain("No keys saved yet");
    expect(count(html, 'role="menuitemradio"')).toBe(1);
    expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Free models/);
    expect(html).not.toContain(">Effort<");
    expect(html).toContain("More models");
  });

  it("shows a key whose last check failed with Test again", () => {
    const html = render(
      { ...withClaude, credentials: [credential(CLAUDE, "anthropic", "invalid")] },
      { name: "main" },
    );
    expect(html).toContain("rejected");
    expect(html).toContain("Test again");
  });

  it("says when roles use different models", () => {
    const html = render(
      {
        ...withClaude,
        roles: {
          ...withClaude.roles,
          planner: [{ credentialId: CLAUDE, model: "claude-fable-5-2", effort: null }],
        },
      },
      { name: "main" },
    );
    expect(html).toContain("Your roles use different models");
  });

  it("the Effort submenu lists exactly the levels the chosen model takes", () => {
    const html = render(
      {
        credentials: [credential(GPT, "openai")],
        roles: everyRole(GPT, "gpt-6.2-astra"),
        settings: null,
      },
      { name: "effort" },
    );
    expect(html).toContain('aria-label="Effort for GPT-6.2 Astra"');
    expect(count(html, 'role="menuitemradio"')).toBe(3);
    for (const level of ["Low", "Medium", "High"]) expect(html).toContain(`>${level}<`);
    expect(html).not.toContain("Extra high");
    expect(count(html, ">Default<")).toBe(1);
    expect(html).toContain("Not yet confirmed for GPT-6.2 Astra");
    const claude = render(withClaude, { name: "effort" });
    expect(count(claude, 'role="menuitemradio"')).toBe(5);
    expect(claude).not.toContain("Not yet confirmed");
  });

  it("More models lists every provider, its default models and any model id", () => {
    const html = render(withClaude, { name: "more" });
    for (const provider of catalog.providers) expect(html).toContain(provider.name);
    expect(html).toMatch(/Anthropic<\/span><span[^>]*>key saved</);
    expect(html).toMatch(/OpenAI<\/span><span[^>]*>needs a key</);
    expect(html).toContain("GPT-6.2 Astra");
    expect(html).toContain("Any OpenRouter model id…");
    expect(html).toContain("Type any model id…");
  });

  it("a model of a provider without a key opens the key form in the menu", () => {
    const html = render(noKeys, {
      name: "add-key",
      providerId: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Add your Anthropic key");
    expect(html).toContain("To use Claude Opus 5.5.");
    expect(html).toContain("API key");
    expect(html).toContain('type="password"');
    expect(html).toContain("Test key and save");
  });

  it("the model id form takes any provider and any id", () => {
    const html = render(noKeys, { name: "model-id", providerId: null });
    expect(html).toContain("Any model id");
    expect(html).toContain("<select");
    expect(count(html, "<option")).toBe(catalog.providers.length);
    expect(html).toContain("Model id");
    const fixed = render(noKeys, { name: "model-id", providerId: "openrouter" });
    expect(fixed).toContain("Any OpenRouter model id");
    expect(fixed).not.toContain("<select");
  });

  it("fits a phone: the panel spans the input and scrolls inside the viewport", () => {
    const html = render(withClaude, { name: "main" });
    expect(html).toContain("inset-x-0");
    expect(html).toContain("sm:w-88");
    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("max-h-[min(34rem,calc(100dvh-10rem))]");
  });
});

describe("model menu states", () => {
  const actions: PickerActions = {
    choose: () => undefined,
    chooseCatalogue: () => undefined,
    useFree: () => undefined,
    setEffort: () => undefined,
    show: () => undefined,
    back: () => undefined,
    retest: () => undefined,
    retry: () => undefined,
    keySaved: () => undefined,
  };
  const menu = (props: Partial<Parameters<typeof ModelMenu>[0]>) =>
    renderToStaticMarkup(
      createElement(ModelMenu, {
        id: "p",
        load: { status: "ready", overview: withClaude },
        view: { name: "main" },
        catalog,
        notice: null,
        testing: {},
        actions,
        ...props,
      }),
    );

  it("shows an API error with Try again", () => {
    const html = menu({ load: { status: "error", message: "Your models could not be loaded." } });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Your models could not be loaded.");
    expect(html).toContain("Try again");
  });

  it("shows a failed switch and a key test in progress", () => {
    const html = menu({
      notice: "The model was not changed. Busy right now, try again in a minute.",
      load: {
        status: "ready",
        overview: { ...withClaude, credentials: [credential(CLAUDE, "anthropic", "invalid")] },
      },
      testing: { [CLAUDE]: "busy" },
    });
    expect(html).toContain("The model was not changed.");
    expect(html).toContain("Testing…");
    expect(html).toContain('aria-disabled="true"');
  });

  it("while loading, says so and keeps the free models and More models unavailable", () => {
    const html = menu({ load: { status: "loading" } });
    expect(html).toContain("Loading your models…");
    expect(html).toContain('aria-busy="true"');
    expect(count(html, 'aria-disabled="true"')).toBe(2);
  });
});

describe("next to the mission input", () => {
  it("sits in the input's bar, before the run button, while bring-your-own models is on", () => {
    expect(isByokEnabled({})).toBe(true);
    const html = renderToStaticMarkup(createElement(MissionInput, { examples: [] }));
    expect(html).toContain('aria-label="Model: Loading models"');
    expect(html.indexOf('aria-haspopup="menu"')).toBeLessThan(html.indexOf('type="submit"'));
    expect(html).toMatch(/<div class="[^"]*\brelative\b[^"]*"><form/);
    expect(html.match(/<form/g)).toHaveLength(1);
  });

  it("is absent when the flag is off", () => {
    const html = renderToStaticMarkup(createElement(MissionInput, { examples: [], models: false }));
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain("Loading models");
  });
});

describe("next to Studio's prompts", () => {
  const { view } = projectFixture({ stage: "built" });
  const composer = (models?: boolean) =>
    renderToStaticMarkup(
      createElement(ChangeComposer, {
        value: "",
        onChange: () => undefined,
        onSubmit: () => undefined,
        scope: null,
        onClearScope: () => undefined,
        gate: changeGate(view, FIXTURE_NOW),
        allowance: versionAllowance(view),
        sending: false,
        onBranch: () => undefined,
        branching: false,
        inputRef: createRef<HTMLTextAreaElement>(),
        ...(models === undefined ? {} : { models }),
      }),
    );

  it("sits in the Studio brief box, before Build, with its menu outside the form", () => {
    const html = renderToStaticMarkup(createElement(StudioHome));
    expect(html).toContain('aria-label="Model: Loading models"');
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(html.indexOf('id="studio-brief"'));
    expect(html.indexOf('aria-haspopup="menu"')).toBeLessThan(html.indexOf('type="submit"'));
    expect(html).toMatch(/<div class="[^"]*\brelative\b[^"]*"><form/);
  });

  it("sits in the Ask for a change composer, before Send, with its menu outside the form", () => {
    const html = composer();
    expect(html).toContain('aria-label="Model: Loading models"');
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(html.indexOf("<textarea"));
    expect(html.indexOf('aria-haspopup="menu"')).toBeLessThan(html.indexOf('type="submit"'));
    expect(html).toMatch(/^<div class="relative"><form/);
    expect(html).toContain("Enter to send");
  });

  it("sits beside the code tier's Write it as code button", () => {
    const html = renderToStaticMarkup(createElement(CodeTierEntry));
    expect(html.indexOf('aria-haspopup="menu"')).toBeGreaterThan(html.indexOf('type="submit"'));
    expect(html).toMatch(/<div class="[^"]*\brelative\b[^"]*"><form/);
  });

  it("is absent from every Studio prompt when the flag is off", () => {
    for (const html of [
      renderToStaticMarkup(createElement(StudioHome, { models: false })),
      composer(false),
      renderToStaticMarkup(createElement(CodeTierEntry, { models: false })),
    ])
      expect(html).not.toContain('aria-haspopup="menu"');
    expect(composer(false)).toContain("Enter to send");
  });

  it("opens upward in the composer so the menu stays on screen", () => {
    const html = renderToStaticMarkup(
      createElement(ModelPicker, {
        initial: withClaude,
        defaultOpen: true,
        placement: "above",
      }),
    );
    expect(html).toContain('data-placement="above"');
    expect(html).toContain("bottom-full");
    expect(html).not.toContain("top-full");
    expect(render(withClaude, { name: "main" })).toContain('data-placement="below"');
  });
});
