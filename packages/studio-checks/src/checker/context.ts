import {
  blockDefinition,
  servedFiles,
  type AppRuntime,
  type Block,
  type BlockDefinition,
  type CheckInput,
  type FillSource,
  type KitCatalogue,
  type Page,
  type ProjectFile,
  type ProjectManifest,
  type ProjectSpec,
  type ScalarSlotDefinition,
  type ScalarSlotKind,
  type SlotDefinition,
} from "@delegate/studio";

import { parseHtmlDocument, type HtmlDocument, type HtmlElement } from "../html/document";
import { scanOutput, type OutputScan } from "../scan/output";

export interface PageView {
  file: string;
  pageId: string | null;
  urlPath: string | null;
  doc: HtmlDocument;
  scan: OutputScan;
}

export interface BlockView {
  page: Page;
  block: Block;
  definition: BlockDefinition | undefined;
}

export interface SlotText {
  pageId: string;
  blockId: string;
  slot: string;
  field: string | null;
  label: string;
  text: string;
  kind: ScalarSlotKind;
  filledBy: "model" | "code";
  source: FillSource;
  sample: boolean;
  listItem: Record<string, unknown> | null;
  maxChars: number | undefined;
}

export interface LooseText {
  where: string;
  text: string;
  pageId?: string;
  origin: "spec" | "dataset";
}

export interface DatasetColumnText {
  datasetId: string;
  datasetName: string;
  column: string;
  joined: string;
}

export interface Location {
  pageId?: string | undefined;
  blockId?: string | undefined;
}

export interface CheckContext {
  input: CheckInput;
  spec: ProjectSpec;
  catalogue: KitCatalogue;
  runtime: AppRuntime | null;
  manifest: ProjectManifest;
  served: ProjectFile[];
  servedPaths: ReadonlySet<string>;
  pages: PageView[];
  styles: { file: string; css: string }[];
  blocks: BlockView[];
  slotTexts: SlotText[];
  looseTexts: LooseText[];
  datasetColumns: DatasetColumnText[];
  text(file: ProjectFile): string;
  blockAt(pageId: string | undefined, blockId: string | undefined): BlockView | undefined;
  locate(page: PageView, element: HtmlElement | undefined): Location;
  describe(location: Location): string;
  pagePath(pageId: string | undefined): string;
  refillable(location: Location, slot?: string): boolean;
}

export function fileText(file: ProjectFile): string {
  if (file.encoding === "utf8") return file.content;
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(
      Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0)),
    );
  } catch {
    return "";
  }
}

function slotDefinitions(definition: BlockDefinition | undefined): Map<string, SlotDefinition> {
  return new Map((definition?.slots ?? []).map((slot) => [slot.name, slot]));
}

function collectSlotTexts(view: BlockView): SlotText[] {
  const definitions = slotDefinitions(view.definition);
  const texts: SlotText[] = [];
  const base = {
    pageId: view.page.id,
    blockId: view.block.id,
    source: view.block.source,
    sample: view.block.sample === true,
  };
  for (const [name, value] of Object.entries(view.block.slots)) {
    const definition = definitions.get(name);
    if (Array.isArray(value)) {
      const fields =
        definition?.kind === "list"
          ? new Map(definition.item.map((field) => [field.name, field]))
          : new Map<string, ScalarSlotDefinition>();
      for (const item of value)
        for (const [field, fieldValue] of Object.entries(item)) {
          if (typeof fieldValue !== "string") continue;
          const fieldDefinition = fields.get(field);
          texts.push({
            ...base,
            slot: name,
            field,
            label: `${definition?.label ?? name}: ${fieldDefinition?.label ?? field}`,
            text: fieldValue,
            kind: fieldDefinition?.kind ?? "text",
            filledBy: fieldDefinition?.filledBy ?? definition?.filledBy ?? "model",
            listItem: item,
            maxChars: fieldDefinition?.maxChars,
          });
        }
      continue;
    }
    if (typeof value !== "string") continue;
    texts.push({
      ...base,
      slot: name,
      field: null,
      label: definition?.label ?? name,
      text: value,
      kind: definition !== undefined && definition.kind !== "list" ? definition.kind : "text",
      filledBy: definition?.filledBy ?? "model",
      listItem: null,
      maxChars:
        definition !== undefined && definition.kind !== "list" ? definition.maxChars : undefined,
    });
  }
  return texts;
}

function collectLooseTexts(spec: ProjectSpec): LooseText[] {
  const texts: LooseText[] = [{ where: "the project name", text: spec.name, origin: "spec" }];
  for (const page of spec.pages) {
    texts.push({
      where: `the title of ${page.path}`,
      text: page.title,
      pageId: page.id,
      origin: "spec",
    });
    if (page.description !== undefined)
      texts.push({
        where: `the description of ${page.path}`,
        text: page.description,
        pageId: page.id,
        origin: "spec",
      });
  }
  for (const collection of spec.collections) {
    texts.push({ where: `the ${collection.name} list`, text: collection.name, origin: "spec" });
    for (const field of collection.fields) {
      texts.push({ where: `a field of ${collection.name}`, text: field.label, origin: "spec" });
      for (const option of field.options ?? [])
        texts.push({ where: `an option of ${collection.name}`, text: option, origin: "spec" });
    }
    for (const row of collection.seed)
      for (const value of Object.values(row))
        if (typeof value === "string")
          texts.push({
            where: `a starting row of ${collection.name}`,
            text: value,
            origin: "spec",
          });
  }
  for (const dataset of spec.datasets) {
    texts.push({
      where: `the name of dataset ${dataset.name}`,
      text: dataset.name,
      origin: "dataset",
    });
    for (const column of dataset.columns)
      texts.push({ where: `a column of ${dataset.name}`, text: column.label, origin: "dataset" });
  }
  for (const feature of spec.aiFeatures)
    texts.push({ where: "an AI feature label", text: feature.label, origin: "spec" });
  if (spec.assistant.greeting !== undefined)
    texts.push({ where: "the assistant greeting", text: spec.assistant.greeting, origin: "spec" });
  return texts;
}

function collectDatasetColumns(input: CheckInput): DatasetColumnText[] {
  const columns: DatasetColumnText[] = [];
  const tables = input.datasets;
  if (tables === undefined) return columns;
  for (const dataset of input.spec.datasets) {
    const table = tables.get(dataset.blobSha256);
    if (table === undefined) continue;
    table.columns.forEach((column, index) => {
      const cells: string[] = [];
      for (const row of table.rows) {
        const cell = row[index];
        cells.push(typeof cell === "string" ? cell.replace(/\n/g, " ") : "");
      }
      columns.push({
        datasetId: dataset.id,
        datasetName: dataset.name,
        column: column.label,
        joined: cells.join("\n"),
      });
    });
  }
  return columns;
}

const PARSE_CACHE_ENTRIES = 16;
const parseCache = new Map<string, { doc: HtmlDocument; scan: OutputScan }>();

export function parsePage(source: string): { doc: HtmlDocument; scan: OutputScan } {
  const cached = parseCache.get(source);
  if (cached !== undefined) return cached;
  const doc = parseHtmlDocument(source);
  const parsed = { doc, scan: scanOutput(doc) };
  if (parseCache.size >= PARSE_CACHE_ENTRIES) {
    const oldest = parseCache.keys().next();
    if (oldest.done !== true) parseCache.delete(oldest.value);
  }
  parseCache.set(source, parsed);
  return parsed;
}

export function createCheckContext(
  input: CheckInput,
  catalogue: KitCatalogue,
  runtime: AppRuntime | null,
): CheckContext {
  const { spec, manifest } = input;
  const served = servedFiles(input.files);
  const servedPaths = new Set(served.map((file) => file.path));
  const pageByFile = new Map(manifest.pages.map((page) => [page.file, page]));
  const texts = new Map<ProjectFile, string>();
  const text = (file: ProjectFile) => {
    let value = texts.get(file);
    if (value === undefined) {
      value = fileText(file);
      texts.set(file, value);
    }
    return value;
  };
  const pages: PageView[] = served
    .filter((file) => file.mediaType.startsWith("text/html"))
    .map((file) => {
      const entry = pageByFile.get(file.path);
      const { doc, scan } = parsePage(text(file));
      return {
        file: file.path,
        pageId: entry?.pageId ?? null,
        urlPath: entry?.path ?? null,
        doc,
        scan,
      };
    });
  const styles = served
    .filter((file) => file.mediaType.startsWith("text/css"))
    .map((file) => ({ file: file.path, css: text(file) }));
  const blocks: BlockView[] = spec.pages.flatMap((page) =>
    page.blocks.map((block) => ({
      page,
      block,
      definition: blockDefinition(catalogue, block.type),
    })),
  );
  const blockIndex = new Map(blocks.map((view) => [`${view.page.id}/${view.block.id}`, view]));
  const pageIndex = new Map(spec.pages.map((page) => [page.id, page]));

  const blockAt = (pageId: string | undefined, blockId: string | undefined) =>
    pageId === undefined || blockId === undefined
      ? undefined
      : blockIndex.get(`${pageId}/${blockId}`);

  const pagePath = (pageId: string | undefined) =>
    pageId === undefined ? "the site" : (pageIndex.get(pageId)?.path ?? pageId);

  return {
    input,
    spec,
    catalogue,
    runtime,
    manifest,
    served,
    servedPaths,
    pages,
    styles,
    blocks,
    slotTexts: blocks.flatMap(collectSlotTexts),
    looseTexts: collectLooseTexts(spec),
    datasetColumns: collectDatasetColumns(input),
    text,
    blockAt,
    pagePath,
    locate(page, element) {
      const location: Location = {};
      if (page.pageId !== null) location.pageId = page.pageId;
      const blockElement = element === undefined ? undefined : page.doc.elements[element.block];
      if (blockElement !== undefined) {
        const id =
          page.doc.attr(blockElement, "data-block-id") ?? page.doc.attr(blockElement, "id");
        if (id !== null && blockAt(location.pageId, id) !== undefined) location.blockId = id;
      }
      return location;
    },
    describe(location) {
      const view = blockAt(location.pageId, location.blockId);
      const where =
        location.pageId === undefined ? "the site" : `page ${pagePath(location.pageId)}`;
      if (view === undefined) return `On ${where}`;
      return `In the ${(view.definition?.title ?? view.block.type).toLowerCase()} block on ${where}`;
    },
    refillable(location, slot) {
      const view = blockAt(location.pageId, location.blockId);
      if (view === undefined || view.block.source === "user") return false;
      const slots = view.definition?.slots ?? [];
      if (slot === undefined) return slots.some((candidate) => candidate.filledBy === "model");
      return slots.some((candidate) => candidate.name === slot && candidate.filledBy === "model");
    },
  };
}
