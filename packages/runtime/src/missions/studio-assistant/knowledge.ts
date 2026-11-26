import {
  type Block,
  type KitCatalogue,
  type KnowledgeChunk,
  type Page,
  type ProjectKnowledge,
  type ProjectSpec,
  type SlotValue,
} from "@delegate/studio";

import { lexicalTerms } from "../../knowledge/memory-store";
import { detectInjection } from "../../quarantine/reader";

export const KNOWLEDGE_LIMITS = {
  titleChars: 120,
  chunkChars: 2_000,
  lineChars: 600,
  topK: 4,
} as const;

const TEXT_KINDS = new Set(["text", "longtext"]);
const NON_TEXT_NAME = /(?:href|url|link|icon|image|src|variant|type|ref|id)$/i;
const NON_TEXT_VALUE = /^(?:https?:|mailto:|tel:|#|\/|data:|javascript:)/i;
const TOKEN_VALUE = /^[a-z0-9][a-z0-9_-]*$/;
const HEADING_SLOTS = ["heading", "headline", "title", "name"] as const;

type TextFilter = (block: Block, slot: string, itemField?: string) => boolean;

function heuristicFilter(): TextFilter {
  return (_block, slot, itemField) => !NON_TEXT_NAME.test(itemField ?? slot);
}

function catalogueFilter(catalogue: KitCatalogue): TextFilter {
  return (block, slot, itemField) => {
    const definition = catalogue.blocks.find((entry) => entry.type === block.type);
    const slotDefinition = definition?.slots.find((entry) => entry.name === slot);
    if (slotDefinition === undefined) return false;
    if (slotDefinition.kind !== "list") return TEXT_KINDS.has(slotDefinition.kind);
    const field = slotDefinition.item.find((entry) => entry.name === itemField);
    return field !== undefined && TEXT_KINDS.has(field.kind);
  };
}

function isProse(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    /\p{L}/u.test(trimmed) &&
    !NON_TEXT_VALUE.test(trimmed) &&
    !TOKEN_VALUE.test(trimmed)
  );
}

function humanise(type: string): string {
  const words = type.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd();
}

function blockHeading(block: Block): string | undefined {
  for (const name of HEADING_SLOTS) {
    const value = block.slots[name];
    if (isProse(value)) return value.trim();
  }
  return undefined;
}

function slotLines(block: Block, name: string, value: SlotValue, keep: TextFilter): string[] {
  if (Array.isArray(value))
    return value.flatMap((item) =>
      Object.entries(item)
        .filter(([field, entry]) => keep(block, name, field) && isProse(entry))
        .map(([, entry]) => String(entry).trim()),
    );
  return keep(block, name) && isProse(value) ? [value.trim()] : [];
}

function blockChunk(page: Page, block: Block, keep: TextFilter): KnowledgeChunk | null {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(block.slots))
    for (const line of slotLines(block, name, value, keep)) {
      const clipped = clip(line.replace(/\s+/g, " "), KNOWLEDGE_LIMITS.lineChars);
      if (!lines.includes(clipped)) lines.push(clipped);
    }
  if (lines.length === 0) return null;
  const title = clip(
    `${page.title} · ${blockHeading(block) ?? humanise(block.type)}`,
    KNOWLEDGE_LIMITS.titleChars,
  );
  let text = "";
  for (const line of lines) {
    const next = text === "" ? line : `${text}\n${line}`;
    if (next.length > KNOWLEDGE_LIMITS.chunkChars) break;
    text = next;
  }
  return { pageId: page.id, blockId: block.id, title, text };
}

export function chunkSpec(spec: ProjectSpec, catalogue?: KitCatalogue): KnowledgeChunk[] {
  const keep = catalogue === undefined ? heuristicFilter() : catalogueFilter(catalogue);
  return spec.pages.flatMap((page) =>
    page.blocks.flatMap((block) => {
      const chunk = blockChunk(page, block, keep);
      return chunk === null ? [] : [chunk];
    }),
  );
}

export function createProjectKnowledge(catalogue?: KitCatalogue): ProjectKnowledge {
  return { chunks: (spec) => chunkSpec(spec, catalogue) };
}

export interface RetrievedProjectChunk extends KnowledgeChunk {
  score: number;
}

export interface ProjectRetrieval {
  chunks: RetrievedProjectChunk[];
  withheld: { pageId: string; blockId: string; span: string }[];
}

export function retrieveChunks(
  chunks: readonly KnowledgeChunk[],
  query: string,
  topK: number = KNOWLEDGE_LIMITS.topK,
): ProjectRetrieval {
  const terms = new Set(lexicalTerms(query));
  const withheld: ProjectRetrieval["withheld"] = [];
  const scored: RetrievedProjectChunk[] = [];
  for (const original of chunks) {
    const titleSpan = detectInjection(original.title);
    if (titleSpan !== undefined) {
      withheld.push({ pageId: original.pageId, blockId: original.blockId, span: titleSpan });
      continue;
    }
    const kept: string[] = [];
    for (const line of original.text.split("\n")) {
      const span = detectInjection(line);
      if (span === undefined) kept.push(line);
      else withheld.push({ pageId: original.pageId, blockId: original.blockId, span });
    }
    if (kept.length === 0) continue;
    const chunk = { ...original, text: kept.join("\n") };
    const titleWords = lexicalTerms(chunk.title);
    const words = lexicalTerms(chunk.text);
    let hits = 0;
    for (const word of words) if (terms.has(word)) hits += 1;
    for (const word of titleWords) if (terms.has(word)) hits += 0.5;
    if (hits === 0) continue;
    scored.push({ ...chunk, score: hits / (1 + Math.log(1 + words.length)) });
  }
  return {
    chunks: scored
      .map((chunk, order) => ({ chunk, order }))
      .sort((a, b) => b.chunk.score - a.chunk.score || a.order - b.order)
      .slice(0, topK)
      .map(({ chunk }) => chunk),
    withheld,
  };
}
