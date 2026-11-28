import {
  blockDefinition,
  canonicalJson,
  encodeDatasetTable,
  ProjectSpecSchema,
  specBytes,
  STUDIO_LIMITS,
  validateSpec,
  type Block,
  type CompileAssets,
  type CompileResult,
  type CompileTarget,
  type FileEntry,
  type FileMediaType,
  type KitCatalogue,
  type Page,
  type ProjectFile,
  type ProjectSpec,
  type SpecIssue,
} from "@delegate/studio";
import { exportHash, outputHash, sha256Hex, specHash } from "@delegate/studio/node";

import { initialState } from "./app/core";
import { coreCollection } from "./app/runtime";
import { KIT_CATALOGUE } from "./catalogue";
import { expressionReferences } from "./expr/expression";
import { BLOCK_RENDERERS } from "./render/blocks";
import { collectionModel } from "./render/blocks/app";
import { type BoundDataset, pageFile, pageRoot, type RenderContext } from "./render/context";
import { renderPage, type RenderedBlock } from "./render/page";
import { readme } from "./readme";
import { KIT_JS } from "./runtime/kit-js.generated";
import { kitStylesheet } from "./themes/stylesheet";
import { KIT_VERSION } from "./version";

export const KIT_JS_PATH = "assets/kit.js";
export const KIT_CSS_PATH = "assets/kit.css";
const RESERVED_PAGE_PATHS = new Set(["/assets"]);
const HEADING_ONE_TYPES = new Set(["hero", "page-header"]);

function projectFile(path: string, mediaType: FileMediaType, content: string): ProjectFile {
  return {
    path,
    mediaType,
    encoding: "utf8",
    content,
    sha256: sha256Hex(content),
    bytes: new TextEncoder().encode(content).byteLength,
  };
}

function schemaIssues(input: unknown): SpecIssue[] {
  try {
    const json = JSON.stringify(input) as string | undefined;
    const bytes = new TextEncoder().encode(json ?? "").byteLength;
    if (bytes > STUDIO_LIMITS.specBytes)
      return [
        {
          code: "spec_too_large",
          message: `The spec is ${String(bytes)} bytes; at most ${String(STUDIO_LIMITS.specBytes)}`,
        },
      ];
  } catch {
    return [{ code: "spec_too_large", message: "The spec cannot be measured" }];
  }
  const parsed = ProjectSpecSchema.safeParse(input);
  if (parsed.success) return [];
  return parsed.error.issues.slice(0, 20).map((issue) => {
    const path = issue.path.map(String);
    const where = path.join(".");
    const inSlots = path.includes("slots");
    const tooBig = issue.code === "too_big";
    return {
      code: inSlots
        ? tooBig
          ? "slot_too_long"
          : "wrong_slot_type"
        : tooBig
          ? "spec_too_large"
          : "unknown_reference",
      message: `${where === "" ? "The spec" : where}: ${issue.message}`.slice(0, 300),
    };
  });
}

function fieldOf(
  spec: ProjectSpec,
  block: Block,
  slot: string,
  owner: "collection" | "dataset",
): { id: string; type: string } | null | undefined {
  const value = block.slots[slot];
  if (value === undefined) return null;
  if (typeof value !== "string") return undefined;
  if (owner === "dataset") {
    const dataset = spec.datasets.find((candidate) => candidate.id === block.slots.dataset);
    return dataset?.columns.find((column) => column.id === value);
  }
  const collection = spec.collections.find((candidate) => candidate.id === block.slots.collection);
  return collection?.fields.find((field) => field.id === value);
}

const FIELD_RULES: Readonly<
  Record<
    string,
    readonly { slot: string; owner: "collection" | "dataset"; types?: readonly string[] }[]
  >
> = {
  chart: [
    { slot: "x", owner: "dataset" },
    { slot: "y", owner: "dataset", types: ["number"] },
  ],
  board: [
    { slot: "groupBy", owner: "collection", types: ["select"] },
    { slot: "titleField", owner: "collection" },
  ],
  calendar: [
    { slot: "dateField", owner: "collection", types: ["date"] },
    { slot: "titleField", owner: "collection" },
  ],
  checklist: [
    { slot: "titleField", owner: "collection" },
    { slot: "doneField", owner: "collection", types: ["boolean"] },
  ],
  "directory-list": [
    { slot: "titleField", owner: "collection" },
    { slot: "categoryField", owner: "collection" },
  ],
};

function kitIssues(spec: ProjectSpec): SpecIssue[] {
  const issues: SpecIssue[] = [];
  for (const page of spec.pages) {
    if (RESERVED_PAGE_PATHS.has(page.path))
      issues.push({
        code: "duplicate_path",
        message: `The path ${page.path} is reserved for the kit's own files`,
        pageId: page.id,
      });
    for (const block of page.blocks) {
      const where = { pageId: page.id, blockId: block.id };
      for (const rule of FIELD_RULES[block.type] ?? []) {
        const field = fieldOf(spec, block, rule.slot, rule.owner);
        if (field === null) continue;
        if (field === undefined)
          issues.push({
            code: "unknown_reference",
            message: `${rule.slot} is not a ${rule.owner === "dataset" ? "column of the block's dataset" : "field of the block's collection"}`,
            slot: rule.slot,
            ...where,
          });
        else if (rule.types !== undefined && !rule.types.includes(field.type))
          issues.push({
            code: "wrong_slot_type",
            message: `${rule.slot} must be a ${rule.types.join(" or ")} field`,
            slot: rule.slot,
            ...where,
          });
      }
      if (block.type === "kpis") {
        const dataset = spec.datasets.find((candidate) => candidate.id === block.slots.dataset);
        const items = Array.isArray(block.slots.items) ? block.slots.items : [];
        items.forEach((item, index) => {
          const column = dataset?.columns.find((candidate) => candidate.id === item.field);
          if (column === undefined)
            issues.push({
              code: "unknown_reference",
              message: `items[${String(index)}].field is not a column of the block's dataset`,
              slot: "items",
              ...where,
            });
          else if (column.type !== "number" && item.aggregate !== "count")
            issues.push({
              code: "wrong_slot_type",
              message: `items[${String(index)}].field must be a number column unless it is counted`,
              slot: "items",
              ...where,
            });
        });
      }
      if (block.type === "summary") {
        const collection = spec.collections.find(
          (candidate) => candidate.id === block.slots.collection,
        );
        const items = Array.isArray(block.slots.items) ? block.slots.items : [];
        items.forEach((item, index) => {
          const references =
            typeof item.expression === "string" ? expressionReferences(item.expression) : null;
          if (references === null)
            issues.push({
              code: "wrong_slot_type",
              message: `items[${String(index)}].expression is not a valid formula`,
              slot: "items",
              ...where,
            });
          else if (
            references.some(
              (name) => collection?.fields.some((field) => field.id === name) !== true,
            )
          )
            issues.push({
              code: "unknown_reference",
              message: `items[${String(index)}].expression names a field the collection does not have`,
              slot: "items",
              ...where,
            });
        });
      }
    }
  }
  for (const collection of spec.collections)
    for (const field of collection.fields) {
      if (field.computed === undefined) continue;
      const references = expressionReferences(field.computed);
      if (references === null)
        issues.push({
          code: "wrong_slot_type",
          message: `The computed field ${collection.id}.${field.id} is not a valid formula`,
        });
      else if (
        references.some((name) => !collection.fields.some((candidate) => candidate.id === name))
      )
        issues.push({
          code: "unknown_reference",
          message: `The computed field ${collection.id}.${field.id} names a field ${collection.id} does not have`,
        });
    }
  return issues;
}

function bindDatasets(
  spec: ProjectSpec,
  assets: CompileAssets | undefined,
): { bound: Map<string, BoundDataset>; issues: SpecIssue[] } {
  const bound = new Map<string, BoundDataset>();
  const issues: SpecIssue[] = [];
  for (const dataset of spec.datasets) {
    const table = assets?.datasets.get(dataset.blobSha256);
    if (table === undefined) {
      issues.push({
        code: "dataset_missing",
        message: `The rows of dataset "${dataset.id}" were not supplied to the compiler`,
      });
      continue;
    }
    let hash: string;
    try {
      hash = sha256Hex(encodeDatasetTable(table));
    } catch {
      issues.push({
        code: "dataset_missing",
        message: `The rows supplied for dataset "${dataset.id}" are not a valid table`,
      });
      continue;
    }
    if (hash !== dataset.blobSha256) {
      issues.push({
        code: "dataset_missing",
        message: `The rows supplied for dataset "${dataset.id}" do not match its hash`,
      });
      continue;
    }
    const sameColumns =
      table.columns.length === dataset.columns.length &&
      table.columns.every((column, index) => {
        const expected = dataset.columns[index];
        return column.id === expected?.id && column.type === expected.type;
      });
    if (!sameColumns) {
      issues.push({
        code: "dataset_missing",
        message: `The rows supplied for dataset "${dataset.id}" have other columns than the spec names`,
      });
      continue;
    }
    bound.set(dataset.id, { dataset, table });
  }
  return { bound, issues };
}

function headingLevels(page: Page): Map<string, 1 | 2> {
  const levels = new Map<string, 1 | 2>();
  let first = true;
  for (const block of page.blocks)
    if (HEADING_ONE_TYPES.has(block.type)) {
      levels.set(block.id, first ? 1 : 2);
      first = false;
    }
  return levels;
}

function renderBlocks(ctx: RenderContext, catalogue: KitCatalogue): RenderedBlock[] {
  return ctx.page.blocks.map((block) => {
    const definition = blockDefinition(catalogue, block.type);
    if (definition === undefined) throw new Error(`The catalogue has no block ${block.type}`);
    const renderer = BLOCK_RENDERERS[block.type];
    if (renderer === undefined) throw new Error(`The kit has no renderer for ${block.type}`);
    const title =
      typeof block.slots.heading === "string"
        ? block.slots.heading
        : block.type === "endpoint" && typeof block.slots.path === "string"
          ? block.slots.path
          : "";
    return {
      id: block.id,
      type: block.type,
      family: definition.family,
      title,
      markup: renderer({ block, definition, ctx }),
    };
  });
}

function siteJson(spec: ProjectSpec): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(spec)), null, 2)}\n`;
}

function entryOf(file: ProjectFile): FileEntry {
  return { path: file.path, mediaType: file.mediaType, sha256: file.sha256, bytes: file.bytes };
}

function compileValid(
  spec: ProjectSpec,
  target: CompileTarget,
  datasets: ReadonlyMap<string, BoundDataset>,
  catalogue: KitCatalogue,
): CompileResult {
  const state = initialState(spec.collections.map(coreCollection));
  const files: ProjectFile[] = [];
  for (const page of spec.pages) {
    const ctx: RenderContext = {
      spec,
      page,
      root: pageRoot(page),
      datasets,
      state,
      headingLevel: headingLevels(page),
    };
    const blocks = renderBlocks(ctx, catalogue);
    const usedCollections = new Set(
      page.blocks.flatMap((block) =>
        typeof block.slots.collection === "string" ? [block.slots.collection] : [],
      ),
    );
    const templates = spec.collections
      .filter((collection) => usedCollections.has(collection.id))
      .map((collection) => collectionModel(collection, state[collection.id] ?? []));
    const hasH1 = page.blocks.some((block) => ctx.headingLevel.get(block.id) === 1);
    files.push(
      projectFile(
        pageFile(page),
        "text/html; charset=utf-8",
        renderPage(ctx, blocks, templates, hasH1),
      ),
    );
  }
  files.push(projectFile(KIT_CSS_PATH, "text/css; charset=utf-8", kitStylesheet(spec.theme)));
  files.push(projectFile(KIT_JS_PATH, "text/javascript; charset=utf-8", KIT_JS));
  if (target === "export") {
    files.push(projectFile("site.json", "application/json; charset=utf-8", siteJson(spec)));
    files.push(projectFile("README.md", "text/markdown; charset=utf-8", readme(spec)));
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const entries = files.map(entryOf);
  const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  if (totalBytes > STUDIO_LIMITS.outputBytes || files.length > STUDIO_LIMITS.outputFiles)
    return {
      ok: false,
      issues: [
        {
          code: "spec_too_large",
          message: `The compiled site would be ${String(totalBytes)} bytes in ${String(files.length)} files; at most ${String(STUDIO_LIMITS.outputBytes)} bytes in ${String(STUDIO_LIMITS.outputFiles)} files`,
        },
      ],
    };
  const kit = files.find((file) => file.path === KIT_JS_PATH);
  return {
    ok: true,
    files,
    manifest: {
      projectId: spec.projectId,
      kitVersion: KIT_VERSION,
      specHash: specHash(spec),
      outputHash: outputHash(entries),
      exportHash: target === "export" ? exportHash(entries) : null,
      target,
      files: entries,
      pages: spec.pages.map((page) => ({
        pageId: page.id,
        path: page.path,
        file: pageFile(page),
        title: page.title,
      })),
      executable: kit === undefined ? [] : [{ path: kit.path, sha256: kit.sha256 }],
      totalBytes,
    },
  };
}

export function compileProject(
  input: ProjectSpec,
  target: CompileTarget,
  assets?: CompileAssets,
  catalogue: KitCatalogue = KIT_CATALOGUE,
): CompileResult {
  try {
    const shapeIssues = schemaIssues(input);
    if (shapeIssues.length > 0) return { ok: false, issues: shapeIssues };
    const spec = ProjectSpecSchema.parse(input);
    if (specBytes(spec) > STUDIO_LIMITS.specBytes)
      return { ok: false, issues: [{ code: "spec_too_large", message: "The spec is too large" }] };
    const issues = [...validateSpec(spec, catalogue), ...kitIssues(spec)];
    if (issues.length > 0) return { ok: false, issues };
    const { bound, issues: datasetIssues } = bindDatasets(spec, assets);
    if (datasetIssues.length > 0) return { ok: false, issues: datasetIssues };
    return compileValid(spec, target === "export" ? "export" : "preview", bound, catalogue);
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          code: "spec_too_large",
          message: `The kit could not compile this project: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`,
        },
      ],
    };
  }
}
