import {
  STUDIO_MISSION_ID,
  applyOps,
  blockDefinition,
  createBaseSpec,
  modelSlotDefinitions,
  type Archetype,
  type ScalarSlotDefinition,
  type SlotDefinition,
  type SlotItem,
  type Slots,
  type StudioCreateInput,
} from "@delegate/studio";
import { scaffoldUnit } from "@delegate/studio/node";
import { FAKE_CATALOGUE, createFakeStudioDeps } from "@delegate/studio/testing";

import { parseRunEvent, type RunEvent, type RunEventDraft } from "../../../events";
import { parseModelsConfig, type ModelsConfig } from "../../../models";
import { type ModelRequest, type ModelStreamEvent } from "../../../providers/types";
import { TEST_MODELS_CONFIG, textTurn } from "../../../testing/fakes";

export const STUDIO_TEST_RUN_ID = "44444444-4444-4444-8444-000000000001";
export const STUDIO_TEST_PROJECT_ID = "55555555-5555-4555-8555-000000000001";
export const STUDIO_TEST_SCAFFOLD_ID = "55555555-5555-4555-8555-000000000100";
export const STUDIO_TEST_NOW = Date.parse("2026-11-26T10:00:00.000Z");
export const LANDING_BRIEF =
  "A landing page for Paws on the Aire, my dog-walking business in Leeds, with booking requests";

export const TWO_MODEL_CONFIG: ModelsConfig = parseModelsConfig({
  ...TEST_MODELS_CONFIG,
  roles: {
    planner: [
      { provider: "fake", model: "fake-planner", contextWindow: 32000, supportsTools: true },
      { provider: "fake", model: "fake-planner-2", contextWindow: 32000, supportsTools: true },
    ],
    worker: [
      { provider: "fake", model: "fake-worker", contextWindow: 32000, supportsTools: true },
      { provider: "fake", model: "fake-worker-2", contextWindow: 32000, supportsTools: true },
    ],
    fast: [
      { provider: "fake", model: "fake-fast", contextWindow: 32000, supportsTools: true },
      { provider: "fake", model: "fake-fast-2", contextWindow: 32000, supportsTools: true },
    ],
  },
});

export const FIRST_MODELS = new Set(["fake-planner", "fake-worker", "fake-fast"]);

export type PromptKind = "brief" | "structure" | "collections" | "fill" | "fix" | "edit" | "other";

export function userText(request: Pick<ModelRequest, "messages">): string {
  return request.messages
    .map((message) => (message.role === "user" ? message.content : ""))
    .join("\n");
}

export function promptKind(request: Pick<ModelRequest, "system" | "messages">): PromptKind {
  const system = request.system;
  if (system.includes("You are Studio's brief writer")) return "brief";
  if (system.includes("You are Studio's composer"))
    return userText(request).includes("Task: collections.") ? "collections" : "structure";
  if (system.includes("You are a Studio copywriter")) return "fill";
  if (system.includes("You are a Studio copy editor")) return "fix";
  if (system.includes("You are Studio's change planner")) return "edit";
  return "other";
}

export function blockTypeOf(request: Pick<ModelRequest, "messages">): string {
  return /^Block type: ([a-z0-9-]+)/m.exec(userText(request))?.[1] ?? "";
}

export function blockIdOf(request: Pick<ModelRequest, "messages">): string {
  return /^Block id: ([a-z0-9-]+)/m.exec(userText(request))?.[1] ?? "";
}

function scalarValue(field: ScalarSlotDefinition, tag: string): string | number | boolean {
  if (field.kind === "enum") return field.options?.[0] ?? "";
  if (field.kind === "number") return field.min ?? 1;
  if (field.kind === "boolean") return true;
  const max = field.maxChars ?? (field.kind === "longtext" ? 1_200 : 160);
  return `${field.label} for ${tag}`.slice(0, max);
}

function slotValue(slot: SlotDefinition, tag: string): Slots[string] {
  if (slot.kind !== "list") return scalarValue(slot, tag);
  const count = Math.min(slot.maxItems, Math.max(slot.minItems, 2));
  return Array.from({ length: count }, (_, index): SlotItem =>
    Object.fromEntries(
      slot.item
        .filter((field) => field.filledBy === "model")
        .map((field) => [field.name, scalarValue(field, `${tag} ${String(index + 1)}`)]),
    ),
  );
}

export function validSlots(type: string, tag = "Paws on the Aire"): Slots {
  const definition = blockDefinition(FAKE_CATALOGUE, type);
  if (definition === undefined) return {};
  return Object.fromEntries(
    modelSlotDefinitions(definition).map((slot) => [slot.name, slotValue(slot, tag)]),
  );
}

export const LANDING_STRUCTURE = {
  pages: [{ id: "home", title: "Home", nav: true }],
  blocks: [
    { page: "home", type: "hero", variant: "split" },
    { page: "home", type: "features" },
    { page: "home", type: "testimonials" },
    { page: "home", type: "faq" },
    { page: "home", type: "contact-form" },
  ],
};

export const LANDING_BRIEF_ANSWER = {
  name: "Paws on the Aire",
  language: "en",
  audience: "Dog owners in Leeds",
  purpose: "Book a dog walk in Leeds",
  tone: "warm",
  fit: "partial",
  requirements: [
    { kind: "hero", text: "An opening section about the walks" },
    { kind: "services", text: "What the walks include" },
    { kind: "booking", text: "Booking requests for walks" },
  ],
  unsupported: [
    {
      feature: "payments",
      text: "Paying for walks online",
      alternative: "A booking request form that opens your e-mail",
    },
  ],
};

export type Answer = unknown;

export interface StudioScript {
  brief?: (request: ModelRequest) => Answer;
  structure?: (request: ModelRequest) => Answer;
  collections?: (request: ModelRequest) => Answer;
  fill?: (request: ModelRequest) => Answer;
  fix?: (request: ModelRequest) => Answer;
  edit?: (request: ModelRequest) => Answer;
}

export const DEFAULT_SCRIPT: Required<StudioScript> = {
  brief: () => LANDING_BRIEF_ANSWER,
  structure: () => LANDING_STRUCTURE,
  collections: () => ({
    collections: [
      {
        id: "entries",
        name: "Entries",
        fields: [{ id: "title", label: "Title", type: "text", required: true }],
        rows: [["First entry"]],
      },
    ],
  }),
  fill: (request) => validSlots(blockTypeOf(request)),
  fix: (request) => validSlots(blockTypeOf(request)),
  edit: () => ({ ops: [], rewrite: [] }),
};

export function answerText(answer: Answer): string {
  return typeof answer === "string" ? answer : JSON.stringify(answer);
}

export function studioTurn(script: StudioScript = {}) {
  const merged = { ...DEFAULT_SCRIPT, ...script };
  return (request: ModelRequest, _index?: number): ModelStreamEvent[] => {
    const kind = promptKind(request);
    if (kind === "other") return textTurn("{}");
    return textTurn(answerText(merged[kind](request)));
  };
}

function wireRequest(body: {
  model: string;
  max_tokens: number;
  messages: { role: string; content: string | null }[];
}): ModelRequest {
  const [system, ...rest] = body.messages;
  return {
    model: body.model,
    maxTokens: body.max_tokens,
    system: system?.content ?? "",
    messages: rest.map((message) =>
      message.role === "assistant"
        ? { role: "assistant" as const, content: message.content ?? "" }
        : { role: "user" as const, content: message.content ?? "" },
    ),
  };
}

function sse(events: readonly ModelStreamEvent[]): Response {
  const chunks: unknown[] = [];
  let usage = { prompt_tokens: 100, completion_tokens: 20 };
  for (const event of events) {
    if (event.type === "text_delta")
      chunks.push({ choices: [{ index: 0, delta: { content: event.text } }] });
    if (event.type === "usage")
      usage = {
        prompt_tokens: event.usage.inputTokens,
        completion_tokens: event.usage.outputTokens,
      };
  }
  chunks.push({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

export interface ScriptedFetch {
  fetchImpl: typeof fetch;
  requests: ModelRequest[];
}

export function scriptedFetch(
  turn: (request: ModelRequest, index: number) => ModelStreamEvent[],
): ScriptedFetch {
  const requests: ModelRequest[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://fake.test/"))
      return Promise.resolve(new Response("not found", { status: 404 }));
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const request = wireRequest(JSON.parse(raw) as Parameters<typeof wireRequest>[0]);
    const index = requests.length;
    requests.push(request);
    return Promise.resolve(sse(turn(request, index)));
  };
  return { fetchImpl, requests };
}

export interface StudioProjectFixture {
  deps: ReturnType<typeof createFakeStudioDeps>;
  input: StudioCreateInput;
  runId: string;
  events: RunEvent[];
  append: (draft: RunEventDraft, at?: number) => RunEvent;
}

export async function createStudioProject(
  options: {
    brief?: string;
    archetype?: Archetype;
    guest?: boolean;
    storageBudgetBytes?: number;
    runId?: string;
    projectId?: string;
  } = {},
): Promise<StudioProjectFixture> {
  const deps = createFakeStudioDeps({
    ...(options.guest === undefined ? {} : { guest: options.guest }),
    ...(options.storageBudgetBytes === undefined
      ? {}
      : { storageBudgetBytes: options.storageBudgetBytes }),
    now: () => new Date(STUDIO_TEST_NOW),
  });
  const runId = options.runId ?? STUDIO_TEST_RUN_ID;
  const projectId = options.projectId ?? STUDIO_TEST_PROJECT_ID;
  const brief = options.brief ?? LANDING_BRIEF;
  const input: StudioCreateInput = {
    mode: "create",
    projectId,
    scaffoldVersionId: STUDIO_TEST_SCAFFOLD_ID,
    brief,
    ...(options.archetype === undefined ? {} : { archetype: options.archetype }),
  };
  const scaffolded = deps.scaffolder.scaffold({
    projectId,
    brief,
    ...(options.archetype === undefined ? {} : { archetype: options.archetype }),
  });
  const base = createBaseSpec({ projectId, kitVersion: deps.compiler.kitVersion });
  const built = applyOps(base, scaffolded.ops);
  if (!built.ok) throw new Error("The scaffold does not apply");
  const compiled = deps.compiler.compile(built.spec, "preview");
  if (!compiled.ok) throw new Error("The scaffold does not compile");
  deps.memory.registerRun(runId);
  const project = await deps.store.createProject({
    id: projectId,
    name: built.spec.name,
    archetype: built.spec.archetype,
  });
  if (!project.ok) throw new Error(project.refusal);
  await deps.store.claimRun(projectId, runId);
  const version = await deps.store.commitVersion({
    id: STUDIO_TEST_SCAFFOLD_ID,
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
  });
  if (!version.ok) throw new Error(version.refusal);
  const events: RunEvent[] = [];
  let clock = STUDIO_TEST_NOW - 5_000;
  const append = (draft: RunEventDraft, at?: number) => {
    clock = at ?? clock + 10;
    const event = parseRunEvent({
      ...draft,
      seq: events.length + 1,
      at: new Date(clock).toISOString(),
    });
    events.push(event);
    return event;
  };
  append({
    runId,
    type: "run.created",
    payload: {
      workspaceId: "00000000-0000-4000-8000-000000000001",
      missionId: STUDIO_MISSION_ID,
      input,
      actor: { type: "guest", id: "guest_1" },
      budget: { maxTokens: 300_000, maxMicroUsd: 0 },
    },
  });
  append({
    runId,
    type: "studio.unit.settled",
    payload: scaffoldUnit(
      {
        projectId,
        brief,
        ...(options.archetype === undefined ? {} : { archetype: options.archetype }),
      },
      scaffolded,
    ),
  });
  append({
    runId,
    type: "studio.version.committed",
    payload: {
      projectId,
      versionId: version.value.id,
      number: 0,
      parentVersionId: null,
      specHash: version.value.specHash,
      outputHash: version.value.outputHash,
      kitVersion: version.value.kitVersion,
      mode: "fallback",
      status: "scaffold",
      blocks: version.value.blocks,
    },
  });
  return { deps, input, runId, events, append };
}
