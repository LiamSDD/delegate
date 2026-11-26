import { BLOCK_FAMILIES, type Block, type Page, type ProjectSpec } from "@delegate/studio";

import { initialState } from "../app/core";
import { coreCollection } from "../app/runtime";
import { KIT_CATALOGUE } from "../catalogue";
import { BLOCK_RENDERERS } from "../render/blocks";
import { collectionModel } from "../render/blocks/app";
import { type BoundDataset, pageFile, pageRoot, type RenderContext } from "../render/context";
import { renderPage, type RenderedBlock } from "../render/page";
import { createKitScaffolder } from "../scaffold";
import { KIT_JS } from "../runtime/kit-js.generated";
import { kitStylesheet } from "../themes/stylesheet";
import { KIT_VERSION } from "../version";
import { datasetFor, PROJECT_ID, SALES_TABLE, scaffoldSpec } from "./fixtures";

const scaffolder = createKitScaffolder();

export function galleryBaseSpec(themeId: string, accent?: string): ProjectSpec {
  const habits = scaffoldSpec("tracker");
  const tasks = scaffoldSpec("tracker", { brief: "A task tracker with a calendar" });
  const listings = scaffoldSpec("directory");
  return {
    schemaVersion: 1,
    projectId: PROJECT_ID,
    kitVersion: KIT_VERSION,
    name: "Kit gallery",
    archetype: "landing",
    language: "en",
    theme: { themeId, ...(accent === undefined ? {} : { accent }) },
    pages: [],
    collections: [...habits.collections, ...tasks.collections, ...listings.collections],
    datasets: [datasetFor(SALES_TABLE)],
    assistant: { enabled: true, greeting: "Ask anything about the kit." },
    aiFeatures: [
      {
        id: "summary",
        kind: "summarise",
        label: "Summarise a text",
        inputMaxChars: 1_000,
        length: "short",
      },
    ],
    requirements: [],
    unsupported: [],
  };
}

export function galleryBlocks(spec: ProjectSpec, family: string): Block[] {
  const brief = scaffolder.scaffold({
    projectId: PROJECT_ID,
    brief: "A landing page for my dog-walking business in Leeds with booking requests",
  }).brief;
  const blocks: Block[] = [];
  for (const definition of KIT_CATALOGUE.blocks.filter((candidate) => candidate.family === family))
    definition.variants.forEach((variant, index) => {
      const block = scaffolder.defaultBlock({
        spec,
        brief,
        type: definition.type,
        blockId: `${definition.type}-${String(index + 1)}`,
      });
      if (block !== null) blocks.push({ ...block, variant });
    });
  return blocks;
}

export interface GalleryFile {
  path: string;
  content: string;
}

export function renderGallery(themeId: string, accent?: string): GalleryFile[] {
  const base = galleryBaseSpec(themeId, accent);
  const pages: Page[] = BLOCK_FAMILIES.map((family, index) => ({
    id: family,
    path: index === 0 ? "/" : `/${family}`,
    title:
      family === "navigation"
        ? "Navigation"
        : `${family.charAt(0).toUpperCase()}${family.slice(1)}`,
    showInNav: true,
    blocks: [],
  }));
  const withPages: ProjectSpec = { ...base, pages };
  const spec: ProjectSpec = {
    ...withPages,
    pages: pages.map((page) => ({ ...page, blocks: galleryBlocks(withPages, page.id) })),
  };
  const datasets = new Map<string, BoundDataset>(
    spec.datasets.map((dataset) => [dataset.id, { dataset, table: SALES_TABLE }]),
  );
  const state = initialState(spec.collections.map(coreCollection));
  const files = spec.pages.map((page) => {
    const levels = new Map<string, 1 | 2>();
    const first = page.blocks.find(
      (block) => block.type === "hero" || block.type === "page-header",
    );
    if (first !== undefined) levels.set(first.id, 1);
    const ctx: RenderContext = {
      spec,
      page,
      root: pageRoot(page),
      datasets,
      state,
      headingLevel: levels,
    };
    const rendered: RenderedBlock[] = page.blocks.map((block) => {
      const definition = KIT_CATALOGUE.blocks.find((candidate) => candidate.type === block.type);
      const renderer = BLOCK_RENDERERS[block.type];
      if (definition === undefined || renderer === undefined)
        throw new Error(`No renderer for ${block.type}`);
      return {
        id: block.id,
        type: block.type,
        family: definition.family === "footer" ? "content" : definition.family,
        title: "",
        markup: renderer({ block, definition, ctx }),
      };
    });
    const used = new Set(
      page.blocks.flatMap((block) =>
        typeof block.slots.collection === "string" ? [block.slots.collection] : [],
      ),
    );
    const templates = spec.collections
      .filter((collection) => used.has(collection.id))
      .map((collection) => collectionModel(collection, state[collection.id] ?? []));
    return {
      path: pageFile(page),
      content: renderPage(ctx, rendered, templates, first !== undefined),
    };
  });
  return [
    ...files,
    { path: "assets/kit.css", content: kitStylesheet(spec.theme) },
    { path: "assets/kit.js", content: KIT_JS },
  ];
}
