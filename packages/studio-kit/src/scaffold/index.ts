import {
  applyOps,
  createBaseSpec,
  ProductBriefSchema,
  projectContext,
  STUDIO_LIMITS,
  validateSlots,
  type AiFeature,
  type Archetype,
  type Block,
  type ProductBrief,
  type ProjectSpec,
  type Requirement,
  type RequirementKind,
  type Scaffolder,
  type ScaffoldInput,
  type ScaffoldResult,
  type Slots,
  type SpecOp,
} from "@delegate/studio";

import { KIT_CATALOGUE, kitBlock } from "../catalogue";
import { KIT_VERSION } from "../version";
import { business } from "./archetypes/business";
import { dashboard, datasetBlocks } from "./archetypes/dashboard";
import { directory } from "./archetypes/directory";
import { docs } from "./archetypes/docs";
import { intake } from "./archetypes/intake";
import { landing } from "./archetypes/landing";
import { portfolio } from "./archetypes/portfolio";
import { tracker } from "./archetypes/tracker";
import { type BriefWords, defaultSlots, wordsFromBrief } from "./defaults";
import {
  type ArchetypeBuilder,
  type ArchetypeContext,
  type ArchetypePlan,
  type PlannedBlock,
  page,
  wants,
} from "./plan";
import {
  clauseFor,
  cleanBrief,
  clip,
  detectArchetypeFromWords,
  detectRequirementKinds,
  detectUnsupported,
  itemNounFromWords,
  projectNameFromWords,
  REQUIREMENT_LABELS,
  REQUIREMENT_RULES,
  themeFromWords,
  toneFromWords,
} from "./words";

const BUILDERS: Readonly<Record<Archetype, ArchetypeBuilder>> = {
  landing,
  business,
  portfolio,
  docs,
  dashboard,
  tracker,
  directory,
  intake,
};

const SAMPLE_BY_DEFAULT = new Set([
  "projects",
  "team",
  "timeline",
  "articles",
  "testimonials",
  "logos",
  "stats",
  "pricing",
  "code-sample",
  "endpoint",
]);

const NOUNS: Partial<Record<Archetype, string>> = { tracker: "item", directory: "listing" };

function aiFeatureFor(text: string): AiFeature {
  if (/\b(classif\w*|categori[sz]\w*|sort (?:into|by)|label|tag)\b/i.test(text))
    return {
      id: "sorter",
      kind: "classify",
      label: "Sort a message",
      inputMaxChars: 1_500,
      labels: ["Question", "Request", "Feedback", "Other"],
    };
  if (/\b(draft|write|reply|respond|compose)\b/i.test(text))
    return {
      id: "drafter",
      kind: "draft",
      label: "Draft a reply",
      inputMaxChars: 1_500,
      purpose: "reply",
      tone: "warm",
    };
  if (/\b(extract|pull out|find the)\b/i.test(text))
    return {
      id: "extractor",
      kind: "extract",
      label: "Pull out the details",
      inputMaxChars: 2_000,
      fields: ["name", "date", "email"],
    };
  return {
    id: "summary",
    kind: "summarise",
    label: "Summarise a text",
    inputMaxChars: 2_000,
    length: "short",
  };
}

function audienceFrom(text: string): string {
  const match =
    /\bfor\s+((?:busy |local |new |small |young |first-time )?[a-z]+(?:[ -][a-z]+)?\s(?:owners|parents|students|teams|people|customers|clients|developers|families|travellers|travelers|businesses|readers|members|users|beginners|cooks|runners))\b/i.exec(
      text,
    );
  return match?.[1] === undefined ? "" : clip(match[1], 200);
}

function withExtras(plan: ArchetypePlan, ctx: ArchetypeContext): ArchetypePlan {
  const blocks = [...plan.blocks];
  const pages = [...plan.pages];
  const aiFeatures = [...(plan.aiFeatures ?? [])];
  let assistant = plan.assistant;
  const homeId = pages[0]?.id ?? "home";
  const insertBeforeLast = (block: PlannedBlock) => {
    const lastHome = blocks.map((candidate) => candidate.pageId).lastIndexOf(homeId);
    const lastType = blocks[lastHome]?.type ?? "";
    const position = ["contact-form", "booking-form", "signup", "intake-form", "faq"].includes(
      lastType,
    )
      ? lastHome
      : lastHome + 1;
    blocks.splice(position, 0, block);
  };
  if (wants(ctx, "ai-feature") && !blocks.some((block) => block.type === "ai-tool")) {
    const feature = aiFeatureFor(ctx.words.text);
    aiFeatures.push(feature);
    insertBeforeLast({
      pageId: homeId,
      type: "ai-tool",
      variant: "panel",
      slots: { heading: feature.label, feature: feature.id },
    });
  }
  if (wants(ctx, "assistant") && !blocks.some((block) => block.type === "assistant")) {
    assistant = {
      enabled: true,
      greeting: `Ask anything about ${clip(ctx.words.name, 80)}.`.slice(0, 160),
    };
    insertBeforeLast({ pageId: homeId, type: "assistant", variant: "panel" });
  }
  if (ctx.datasets.length > 0 && ctx.archetype !== "dashboard") {
    pages.push(page("data", "/data", "Data"));
    blocks.push({ pageId: "data", type: "page-header", slots: { title: "Data" } });
    ctx.datasets.forEach((dataset, index) =>
      blocks.push(...datasetBlocks(dataset, "data", index === 0 ? "" : `d${String(index + 1)}-`)),
    );
  }
  return { ...plan, pages, blocks, aiFeatures, ...(assistant === undefined ? {} : { assistant }) };
}

function withFacts(plan: ArchetypePlan, facts: readonly { text: string }[]): ArchetypePlan {
  if (facts.length === 0) return plan;
  const body = clip(
    facts
      .slice(0, 6)
      .map((fact) => fact.text)
      .join("\n\n"),
    1_800,
  );
  const index = plan.blocks.findIndex((block) => block.type === "text");
  if (index >= 0) {
    const blocks = [...plan.blocks];
    const current = blocks[index];
    if (current !== undefined)
      blocks[index] = { ...current, slots: { ...(current.slots ?? {}), body } };
    return { ...plan, blocks };
  }
  const homeId = plan.pages[0]?.id ?? "home";
  const blocks = [...plan.blocks];
  const after = blocks.findIndex(
    (block) => block.pageId === homeId && block.type !== "hero" && block.type !== "page-header",
  );
  blocks.splice(after < 0 ? blocks.length : after + 1, 0, {
    pageId: homeId,
    type: "text",
    variant: "narrow",
    slots: { heading: "About", body },
  });
  return { ...plan, blocks };
}

function uniqueId(taken: Set<string>, wanted: string): string {
  const base = wanted.slice(0, 28);
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) id = `${base}-${String(suffix)}`;
  taken.add(id);
  return id;
}

function apply(spec: ProjectSpec, ops: readonly SpecOp[]): ProjectSpec {
  const result = applyOps(spec, ops);
  if (!result.ok)
    throw new Error(
      `The scaffold produced an operation that does not apply: ${result.issues[0]?.message ?? ""}`,
    );
  return result.spec;
}

function requirementsFor(
  spec: ProjectSpec,
  kinds: readonly RequirementKind[],
  text: string,
): Requirement[] {
  const wanted: RequirementKind[] = ["hero", ...kinds.filter((kind) => kind !== "hero")];
  if (spec.pages.length > 1 && /\bpages\b/i.test(text)) wanted.push("multi-page");
  const requirements: Requirement[] = [];
  for (const kind of wanted) {
    if (requirements.length >= STUDIO_LIMITS.requirements) break;
    let found: { pageId: string; blockId: string } | null = null;
    for (const candidatePage of spec.pages) {
      const block = candidatePage.blocks.find(
        (candidate) => kitBlock(candidate.type)?.satisfies.includes(kind) === true,
      );
      if (block !== undefined) {
        found = { pageId: candidatePage.id, blockId: block.id };
        break;
      }
    }
    if (found === null && !(kind === "multi-page" && spec.pages.length > 1)) continue;
    const rule = REQUIREMENT_RULES.find(([candidate]) => candidate === kind)?.[1];
    const phrase = rule === undefined ? null : clauseFor(text, rule);
    requirements.push({
      id: `r-${kind}`,
      kind,
      text: clip(phrase === null || phrase.length < 3 ? REQUIREMENT_LABELS[kind] : phrase, 160),
      status: "met",
      ...(found ?? {}),
    });
  }
  return requirements;
}

export function scaffoldProject(input: ScaffoldInput): ScaffoldResult {
  const text = clip(cleanBrief(input.brief), STUDIO_LIMITS.briefChars) || "A new site";
  const datasets = (input.datasets ?? []).slice(0, STUDIO_LIMITS.datasets);
  const detected = detectArchetypeFromWords(text);
  const archetype: Archetype =
    input.archetype ?? (datasets.length > 0 && detected === "landing" ? "dashboard" : detected);
  const name = projectNameFromWords(text, archetype);
  const kinds = detectRequirementKinds(text);
  const unsupported = detectUnsupported(text).slice(0, STUDIO_LIMITS.requirements);
  const theme = themeFromWords(text, archetype);
  const provisional: ProductBrief = {
    name,
    archetype,
    language: "en",
    audience: audienceFrom(text),
    purpose: clip(text, 300),
    tone: toneFromWords(text, archetype),
    requirements: kinds.map((kind) => ({
      id: `r-${kind}`,
      kind,
      text: REQUIREMENT_LABELS[kind],
      status: "planned" as const,
    })),
    unsupported,
    fit: unsupported.some((entry) => entry.feature === "brand-clone")
      ? "unsupported"
      : unsupported.length > 0
        ? "partial"
        : "supported",
    source: "default",
  };
  const words: BriefWords = { ...wordsFromBrief(provisional, text), kinds };
  const ctx: ArchetypeContext = {
    archetype,
    words,
    brief: provisional,
    datasets,
    noun: itemNounFromWords(text, NOUNS[archetype] ?? "item"),
  };
  const plan = withFacts(withExtras(BUILDERS[archetype](ctx), ctx), input.content?.facts ?? []);

  const setup: SpecOp[] = [
    { op: "set_meta", name, archetype, language: "en" },
    {
      op: "set_theme",
      theme: {
        themeId: theme.themeId,
        accent: theme.accent,
        ...(theme.font === undefined ? {} : { font: theme.font }),
      },
    },
    ...plan.pages.map((planned): SpecOp => ({ op: "add_page", page: planned })),
    ...(plan.collections ?? []).map((collection): SpecOp => ({ op: "set_collection", collection })),
    ...datasets.map((dataset): SpecOp => ({ op: "set_dataset", dataset })),
    ...(plan.aiFeatures ?? []).map((feature): SpecOp => ({ op: "set_ai_feature", feature })),
    ...(plan.assistant === undefined
      ? []
      : [{ op: "set_assistant" as const, assistant: plan.assistant }]),
  ];
  const base = createBaseSpec({ projectId: input.projectId, kitVersion: KIT_VERSION });
  const taken = new Map<string, Set<string>>();
  const placed = plan.blocks.slice(0, STUDIO_LIMITS.createBlocks).map((planned) => {
    const ids = taken.get(planned.pageId) ?? new Set<string>();
    taken.set(planned.pageId, ids);
    return { planned, id: uniqueId(ids, planned.id ?? planned.type) };
  });
  const skeleton = apply(base, [
    ...setup,
    ...placed.map(({ planned, id }): SpecOp => ({
      op: "add_block",
      pageId: planned.pageId,
      block: { id, type: planned.type, slots: {}, source: "default" },
    })),
  ]);
  const blockOps: SpecOp[] = [];
  for (const { planned, id } of placed) {
    const definition = kitBlock(planned.type);
    if (definition === undefined) continue;
    const defaults = defaultSlots(planned.type, { spec: skeleton, brief: provisional, words });
    const slots: Slots = { ...(defaults ?? {}), ...(planned.slots ?? {}) };
    if (defaults === null && planned.slots === undefined) continue;
    if (validateSlots(definition, slots, { spec: skeleton, catalogue: KIT_CATALOGUE }).length > 0)
      continue;
    const sample = planned.sample ?? SAMPLE_BY_DEFAULT.has(planned.type);
    const variant =
      planned.variant !== undefined && definition.variants.includes(planned.variant)
        ? planned.variant
        : definition.variants[0];
    const block: Block = {
      id,
      type: planned.type,
      ...(variant === undefined ? {} : { variant }),
      slots,
      source: "default",
      ...(sample && definition.mayBeSample ? { sample: true } : {}),
    };
    blockOps.push({ op: "add_block", pageId: planned.pageId, block });
  }
  const built = apply(base, [...setup, ...blockOps]);
  const requirements = requirementsFor(built, kinds, text);
  const brief = ProductBriefSchema.parse({
    ...provisional,
    requirements: requirements.map(({ pageId: _page, blockId: _block, ...rest }) => ({
      ...rest,
      status: "planned",
    })),
  });
  return {
    brief,
    ops: [
      ...setup,
      ...blockOps,
      { op: "set_requirements", requirements, unsupported },
      {
        op: "set_context",
        context: projectContext({ words: text, brief: provisional, content: input.content }),
      },
    ],
  };
}

export function defaultKitBlock(input: {
  spec: ProjectSpec;
  brief: ProductBrief;
  type: string;
  blockId: string;
}): Block | null {
  const definition = kitBlock(input.type);
  if (definition === undefined) return null;
  const words = wordsFromBrief(input.brief);
  const slots = defaultSlots(input.type, { spec: input.spec, brief: input.brief, words });
  if (slots === null) return null;
  if (validateSlots(definition, slots, { spec: input.spec, catalogue: KIT_CATALOGUE }).length > 0)
    return null;
  const sample =
    definition.mayBeSample &&
    (SAMPLE_BY_DEFAULT.has(input.type) ||
      (input.type === "price-list" && words.prices.length === 0));
  const variant = definition.variants[0];
  return {
    id: input.blockId,
    type: input.type,
    ...(variant === undefined ? {} : { variant }),
    slots,
    source: "default",
    ...(sample ? { sample: true } : {}),
  };
}

export function createKitScaffolder(): Scaffolder {
  return {
    detectArchetype: (brief) => detectArchetypeFromWords(cleanBrief(brief)),
    scaffold: scaffoldProject,
    defaultBlock: defaultKitBlock,
  };
}
