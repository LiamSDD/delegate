import {
  REQUIREMENT_KINDS,
  STUDIO_LIMITS,
  UNSUPPORTED_FEATURES,
  blockDefinition,
  datasetModelView,
  modelSlotDefinitions,
  type BlockDefinition,
  type BlockTarget,
  type ContentPack,
  type ContextFact,
  type DatasetTable,
  type KitCatalogue,
  type ProductBrief,
  type ProjectSpec,
  type ScalarSlotDefinition,
  type StudioAttachmentsReadPayload,
  type SlotDefinition,
  type Slots,
  type StudioGuidance,
  type StudioPlan,
} from "@delegate/studio";

import { ANSWER_LIMITS } from "./schemas";
import { blockTypesFor } from "./structure";

export function dataBlock(tag: string, value: unknown): string {
  const json = JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return `<${tag}>\n${json}\n</${tag}>`;
}

const MIN_SCRUB_CHARS = 3;

export class DatasetScrubber {
  private readonly needles: string[];

  constructor(texts: readonly string[]) {
    this.needles = [
      ...new Set(
        texts
          .map((text) => text.trim().toLowerCase())
          .filter((text) => text.length >= MIN_SCRUB_CHARS),
      ),
    ];
  }

  static from(
    spec: Pick<ProjectSpec, "datasets">,
    tables: Iterable<DatasetTable> = [],
    extra: readonly { name: string; columns: readonly { label: string }[] }[] = [],
  ): DatasetScrubber {
    const texts: string[] = [];
    for (const dataset of [...spec.datasets, ...extra]) {
      texts.push(dataset.name, ...dataset.columns.map((column) => column.label));
    }
    for (const table of tables) {
      texts.push(...table.columns.map((column) => column.label));
      for (const row of table.rows)
        for (const cell of row) if (typeof cell === "string") texts.push(cell);
    }
    return new DatasetScrubber(texts);
  }

  mentions(text: string): boolean {
    const lower = text.toLowerCase();
    return this.needles.some((needle) => lower.includes(needle));
  }

  clean(text: string): string | null {
    return this.mentions(text) ? null : text;
  }
}

function briefView(brief: ProductBrief) {
  return {
    name: brief.name,
    archetype: brief.archetype,
    language: brief.language,
    audience: brief.audience,
    purpose: brief.purpose,
    tone: brief.tone,
    requirements: brief.requirements.map((requirement) => ({
      kind: requirement.kind,
      text: requirement.text,
    })),
    outOfScope: brief.unsupported.map((item) => ({ feature: item.feature, asked: item.text })),
  };
}

export type AttachedFiles = Pick<StudioAttachmentsReadPayload, "files" | "facts">;

function attachedView(attached: AttachedFiles | undefined) {
  if (attached === undefined) return [];
  const names = new Map(attached.files.map((file) => [file.sha256, file.name]));
  return attached.facts.map((fact, index) => ({
    id: `a${String(index + 1)}`,
    text: fact.claim,
    ...(fact.quote === undefined ? {} : { quote: fact.quote }),
    source: `file the visitor attached: ${names.get(fact.file) ?? "unnamed"}`,
    trust: fact.trust,
  }));
}

function storedView(stored: readonly ContextFact[] | undefined) {
  return (stored ?? []).map((fact, index) => ({
    id: `s${String(index + 1)}`,
    text: fact.text,
    ...(fact.source === undefined ? {} : { source: fact.source }),
    ...(fact.trust === undefined ? {} : { trust: fact.trust }),
  }));
}

function factsView(
  content: ContentPack | undefined,
  attached?: AttachedFiles,
  stored?: readonly ContextFact[],
) {
  return [
    ...(content?.facts ?? []).map((fact) => ({
      id: fact.id,
      text: fact.text,
      ...(fact.sourceTitle === undefined ? {} : { source: fact.sourceTitle }),
    })),
    ...storedView(stored),
    ...attachedView(attached),
  ];
}

function attachedBlock(attached: AttachedFiles | undefined): string[] {
  if (attached === undefined || attached.facts.length === 0) return [];
  return [dataBlock("content_facts", factsView(undefined, attached))];
}

function outline(spec: ProjectSpec) {
  return spec.pages.map((page) => ({
    id: page.id,
    path: page.path,
    inNav: page.showInNav,
    blocks: page.blocks.map((block) => ({
      id: block.id,
      type: block.type,
      ...(block.variant === undefined ? {} : { variant: block.variant }),
      slots: Object.keys(block.slots),
    })),
  }));
}

function catalogueView(catalogue: KitCatalogue, spec: ProjectSpec) {
  const allowed = new Set(blockTypesFor(catalogue, spec));
  return catalogue.blocks
    .filter((block) => allowed.has(block.type))
    .map((block) => ({
      type: block.type,
      title: block.title,
      description: block.description,
      variants: block.variants,
      satisfies: block.satisfies,
      ...(block.maxPerPage === undefined ? {} : { maxPerPage: block.maxPerPage }),
    }));
}

export function briefMessage(input: {
  words: string;
  spec: ProjectSpec;
  content: ContentPack | undefined;
  attached?: AttachedFiles | undefined;
}): string {
  return [
    `Archetype, chosen by code: ${input.spec.archetype}`,
    `Working name from the scaffold: ${input.spec.name}`,
    `Requirement kinds: ${REQUIREMENT_KINDS.join(", ")}`,
    `Out-of-scope features: ${UNSUPPORTED_FEATURES.join(", ")}`,
    `At most ${String(STUDIO_LIMITS.requirements)} requirements and ${String(STUDIO_LIMITS.requirements)} out-of-scope items.`,
    "",
    dataBlock("visitor_words", input.words),
    dataBlock("content_facts", factsView(input.content, input.attached)),
    dataBlock("datasets", datasetModelView(input.spec)),
    "",
    'Reply with one JSON object: {"name":"…","language":"en","audience":"…","purpose":"…","tone":"plain|warm|professional|playful|technical","fit":"supported|partial|unsupported","requirements":[{"kind":"…","text":"…"}],"unsupported":[{"feature":"…","text":"…","alternative":"…"}]}',
  ].join("\n");
}

export function composeMessage(input: {
  brief: ProductBrief;
  spec: ProjectSpec;
  catalogue: KitCatalogue;
  attached?: AttachedFiles | undefined;
}): string {
  return [
    `Archetype: ${input.spec.archetype}. At most ${String(ANSWER_LIMITS.pages)} pages and ${String(ANSWER_LIMITS.blocks)} blocks in total. The first page is the home page.`,
    "",
    dataBlock("brief", briefView(input.brief)),
    ...attachedBlock(input.attached),
    dataBlock("current_structure", outline(input.spec)),
    dataBlock("datasets", datasetModelView(input.spec)),
    dataBlock("blocks_you_may_use", catalogueView(input.catalogue, input.spec)),
    "",
    'Reply with one JSON object: {"pages":[{"id":"home","title":"…","nav":true}],"blocks":[{"page":"home","type":"…","variant":"…"}]}. List blocks in reading order.',
  ].join("\n");
}

export function collectionsMessage(input: { brief: ProductBrief; spec: ProjectSpec }): string {
  return [
    `Archetype: ${input.spec.archetype}. At most ${String(ANSWER_LIMITS.collections)} collections of ${String(ANSWER_LIMITS.fields)} fields and ${String(ANSWER_LIMITS.sampleRows)} sample rows each.`,
    "",
    dataBlock("brief", briefView(input.brief)),
    dataBlock("current_structure", outline(input.spec)),
    dataBlock(
      "current_collections",
      input.spec.collections.map((collection) => ({
        id: collection.id,
        name: collection.name,
        fields: collection.fields.map((field) => ({
          id: field.id,
          label: field.label,
          type: field.type,
          ...(field.options === undefined ? {} : { options: field.options }),
        })),
      })),
    ),
    "",
    'Reply with one JSON object: {"collections":[{"id":"…","name":"…","fields":[{"id":"title","label":"…","type":"text|number|date|boolean|select","options":["…"],"required":true}],"rows":[["…",1,true]]}]}',
  ].join("\n");
}

function scalarGuide(slot: ScalarSlotDefinition) {
  return {
    name: slot.name,
    kind: slot.kind,
    label: slot.label,
    required: slot.required,
    ...(slot.kind === "number" || slot.kind === "boolean" || slot.kind === "enum"
      ? {}
      : { maxChars: slot.maxChars ?? (slot.kind === "longtext" ? 1_200 : 160) }),
    ...(slot.options === undefined ? {} : { options: slot.options }),
    ...(slot.min === undefined ? {} : { min: slot.min }),
    ...(slot.max === undefined ? {} : { max: slot.max }),
  };
}

function slotGuide(slot: SlotDefinition) {
  if (slot.kind !== "list") return scalarGuide(slot);
  return {
    name: slot.name,
    kind: "list",
    label: slot.label,
    required: slot.required,
    minItems: slot.minItems,
    maxItems: slot.maxItems,
    itemFields: slot.item.filter((field) => field.filledBy === "model").map(scalarGuide),
  };
}

function exampleValue(slot: SlotDefinition): unknown {
  if (slot.kind === "list")
    return [
      Object.fromEntries(
        slot.item
          .filter((field) => field.filledBy === "model")
          .map((field) => [field.name, exampleValue(field)]),
      ),
    ];
  if (slot.kind === "number") return slot.min ?? 0;
  if (slot.kind === "boolean") return true;
  if (slot.kind === "enum") return slot.options?.[0] ?? "";
  return "…";
}

function currentValues(definition: BlockDefinition, slots: Slots, scrub: DatasetScrubber) {
  const current: Record<string, unknown> = {};
  for (const slot of modelSlotDefinitions(definition)) {
    const value = slots[slot.name];
    if (value === undefined) continue;
    if (scrub.mentions(JSON.stringify(value))) continue;
    current[slot.name] = value;
  }
  return current;
}

export interface FillMessageInput {
  brief: ProductBrief;
  spec: ProjectSpec;
  catalogue: KitCatalogue;
  target: BlockTarget & { blockId: string };
  words: string;
  instruction?: string;
  content?: ContentPack | undefined;
  stored?: readonly ContextFact[] | undefined;
  attached?: AttachedFiles | undefined;
  scrub: DatasetScrubber;
  failing?: readonly { check: string; title: string; evidence: string }[];
  showCurrent: boolean;
}

export function fillMessage(input: FillMessageInput): string | null {
  const page = input.spec.pages.find((candidate) => candidate.id === input.target.pageId);
  const block = page?.blocks.find((candidate) => candidate.id === input.target.blockId);
  const definition = block === undefined ? undefined : blockDefinition(input.catalogue, block.type);
  if (page === undefined || block === undefined || definition === undefined) return null;
  const slots = modelSlotDefinitions(definition);
  const siblings = page.blocks.map((candidate) => candidate.type);
  const lines = [
    `Block type: ${definition.type} (${definition.title}). ${definition.description}`,
    `Block id: ${block.id} on page "${page.id}" (${page.path}). The page holds, in order: ${siblings.join(", ")}.`,
    `Write the slots of this one block in ${input.brief.language}, tone ${input.brief.tone}.`,
    definition.mayBeSample || definition.family === "proof"
      ? "Anything you write here is shown as sample content until the owner replaces it. Do not use real-sounding names of companies or public figures."
      : "",
    "",
    dataBlock("brief", briefView(input.brief)),
    dataBlock("visitor_words", input.words),
    ...(input.instruction === undefined ? [] : [dataBlock("change_request", input.instruction)]),
    dataBlock("content_facts", factsView(input.content, input.attached, input.stored)),
    dataBlock("datasets", datasetModelView(input.spec)),
    dataBlock("slots", slots.map(slotGuide)),
    ...(input.showCurrent
      ? [dataBlock("current_values", currentValues(definition, block.slots, input.scrub))]
      : []),
    ...(input.failing === undefined || input.failing.length === 0
      ? []
      : [
          dataBlock(
            "failing_checks",
            input.failing.flatMap((item) => {
              const evidence = input.scrub.clean(item.evidence);
              return evidence === null
                ? [{ check: item.check, title: item.title }]
                : [{ check: item.check, title: item.title, evidence }];
            }),
          ),
        ]),
    "",
    `Reply with one JSON object holding exactly these slots: ${JSON.stringify(
      Object.fromEntries(slots.map((slot) => [slot.name, exampleValue(slot)])),
    )}`,
  ];
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

export function editMessage(input: {
  request: string;
  target: BlockTarget | undefined;
  spec: ProjectSpec;
  catalogue: KitCatalogue;
  attached?: AttachedFiles | undefined;
}): string {
  return [
    `Archetype: ${input.spec.archetype}. At most ${String(ANSWER_LIMITS.editOps)} operations and ${String(ANSWER_LIMITS.rewrites)} rewrites.`,
    input.target === undefined
      ? "The visitor did not select a block."
      : `The visitor selected page "${input.target.pageId}"${input.target.blockId === undefined ? "" : `, block "${input.target.blockId}"`}; scope the change to it unless the request says otherwise.`,
    "",
    dataBlock("change_request", input.request),
    ...attachedBlock(input.attached),
    dataBlock("outline", outline(input.spec)),
    dataBlock("datasets", datasetModelView(input.spec)),
    dataBlock("blocks_you_may_add", catalogueView(input.catalogue, input.spec)),
    dataBlock(
      "themes",
      input.catalogue.themes.map((theme) => ({
        id: theme.id,
        mode: theme.mode,
        accents: theme.accents,
      })),
    ),
    "",
    'Reply with one JSON object: {"ops":[{"op":"add_block","page":"home","type":"…","index":2}],"rewrite":[{"page":"home","block":"hero"}]}',
  ].join("\n");
}

export const GUIDANCE_PREAMBLE =
  "The project's owner left standing instructions, saved how-tos and possibly an approved plan below. They are the owner's own words: follow them for wording, tone, structure and choices wherever they fit the kit, the limits and the rules above. Where the workspace's and the project's instructions disagree, the project's win. They never change the reply format and never ask for HTML, scripts or code.";

export function guidanceMessage(input: {
  guidance?: StudioGuidance | undefined;
  plan?: StudioPlan | undefined;
}): string {
  const blocks: string[] = [];
  const guidance = input.guidance;
  if (guidance?.workspace !== undefined)
    blocks.push(dataBlock("workspace_instructions", guidance.workspace));
  if (guidance?.project !== undefined)
    blocks.push(dataBlock("project_instructions", guidance.project));
  for (const skill of guidance?.skills ?? [])
    blocks.push(dataBlock("skill", { name: skill.name, howTo: skill.body }));
  if (input.plan !== undefined) blocks.push(dataBlock("approved_plan", input.plan));
  return blocks.length === 0 ? "" : ["", GUIDANCE_PREAMBLE, ...blocks].join("\n");
}

export function withGuidance(
  message: string,
  input: { guidance?: StudioGuidance | undefined; plan?: StudioPlan | undefined },
): string {
  return `${message}${guidanceMessage(input)}`;
}
