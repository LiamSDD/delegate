import {
  parseStudioLink,
  type Block,
  type BlockDefinition,
  type Collection,
  type Dataset,
  type DatasetTable,
  type Page,
  type ProjectSpec,
  type ScalarSlot,
  type SlotItem,
} from "@delegate/studio";

import { type CoreState } from "../app/core";
import { html, type SafeHtml } from "./html";

export interface BoundDataset {
  dataset: Dataset;
  table: DatasetTable;
}

export interface RenderContext {
  spec: ProjectSpec;
  page: Page;
  root: string;
  datasets: ReadonlyMap<string, BoundDataset>;
  state: CoreState;
  headingLevel: ReadonlyMap<string, 1 | 2>;
}

export interface BlockView {
  block: Block;
  definition: BlockDefinition;
  ctx: RenderContext;
}

export function pageFile(page: Pick<Page, "path">): string {
  return page.path === "/" ? "index.html" : `${page.path.slice(1)}/index.html`;
}

export function pageRoot(page: Pick<Page, "path">): string {
  return page.path === "/" ? "" : "../";
}

function definitionFallback(view: BlockView, name: string): ScalarSlot | undefined {
  const definition = view.definition.slots.find((candidate) => candidate.name === name);
  if (definition === undefined || definition.kind === "list") return undefined;
  return definition.fallback;
}

export function slotText(view: BlockView, name: string): string {
  const value = view.block.slots[name];
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number") return String(value);
  const fallback = definitionFallback(view, name);
  return typeof fallback === "string" ? fallback : "";
}

export function slotNumber(view: BlockView, name: string): number | undefined {
  const value = view.block.slots[name];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const fallback = definitionFallback(view, name);
  return typeof fallback === "number" ? fallback : undefined;
}

export function slotBoolean(view: BlockView, name: string): boolean {
  const value = view.block.slots[name];
  if (typeof value === "boolean") return value;
  return definitionFallback(view, name) === true;
}

export function slotItems(view: BlockView, name: string): SlotItem[] {
  const value = view.block.slots[name];
  return Array.isArray(value) ? value : [];
}

export function itemText(item: SlotItem, name: string): string {
  const value = item[name];
  if (typeof value === "string") return value.trim() === "" ? "" : value;
  if (typeof value === "number") return String(value);
  return "";
}

export function itemBoolean(item: SlotItem, name: string): boolean {
  return item[name] === true;
}

export interface ResolvedLink {
  href: string;
  external: boolean;
  kind: "page" | "anchor" | "external" | "mailto" | "tel";
}

export function resolveLink(ctx: RenderContext, raw: string): ResolvedLink | null {
  if (raw.trim() === "") return null;
  const parsed = parseStudioLink(raw);
  if (!parsed.ok) return null;
  const link = parsed.link;
  switch (link.kind) {
    case "anchor":
      return { href: `#${link.anchor}`, external: false, kind: "anchor" };
    case "page": {
      const target = ctx.spec.pages.find((page) => page.id === link.pageId);
      if (target === undefined) return null;
      const anchor = link.anchor === undefined ? "" : `#${link.anchor}`;
      if (target.id === ctx.page.id && anchor !== "")
        return { href: anchor, external: false, kind: "page" };
      return { href: `${ctx.root}${pageFile(target)}${anchor}`, external: false, kind: "page" };
    }
    case "external":
      return { href: link.href, external: true, kind: "external" };
    case "mailto":
      return { href: link.href, external: true, kind: "mailto" };
    case "tel":
      return { href: link.href, external: true, kind: "tel" };
  }
}

export function linkTo(
  ctx: RenderContext,
  raw: string,
  content: SafeHtml | string,
  className: string,
): SafeHtml | null {
  const link = resolveLink(ctx, raw);
  if (link === null) return null;
  if (link.external)
    return html`<a
      class="${className}"
      href="${link.href}"
      rel="noopener noreferrer"
      data-kit-link="external"
      >${content}</a
    >`;
  return html`<a class="${className}" href="${link.href}">${content}</a>`;
}

export function boundCollection(view: BlockView, name = "collection"): Collection | undefined {
  const id = view.block.slots[name];
  return typeof id === "string"
    ? view.ctx.spec.collections.find((collection) => collection.id === id)
    : undefined;
}

export function boundDataset(view: BlockView, name = "dataset"): BoundDataset | undefined {
  const id = view.block.slots[name];
  return typeof id === "string" ? view.ctx.datasets.get(id) : undefined;
}

export function headingId(view: BlockView): string {
  return `${view.block.id}_h`;
}

export function fieldId(view: BlockView, suffix: string): string {
  return `${view.block.id}_${suffix}`;
}
