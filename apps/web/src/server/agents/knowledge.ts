import { createHash } from "node:crypto";

import {
  type AgentKnowledgeDraft,
  AgentKnowledgeLimitError,
  type AgentKnowledgeRow,
  deleteAgentKnowledge,
  insertAgentKnowledge,
  listAgentKnowledge,
  MAX_AGENT_KNOWLEDGE,
  newAgentKnowledgeId,
} from "@delegate/db/custom-agents";
import {
  agentKnowledgeCollection,
  type AgentKnowledgeKind,
  type BundleKnowledge,
  type KnowledgeStore,
} from "@delegate/runtime";
import { detectInjection, FetchBlockedError, type Fetcher } from "@delegate/runtime/security";
import { chunkPage, embedAll, type EmbeddingProvider } from "@delegate/runtime/server";
import { z } from "zod";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { extractFileText, htmlText, KNOWLEDGE_TEXT_MAX_CHARS } from "./extract";

export const KNOWLEDGE_MAX_CHUNKS = 400;
export const KNOWLEDGE_EMBED_BUDGET_MS = 20_000;

export interface KnowledgeServices {
  store: (session: GuestSession) => KnowledgeStore;
  fetcher: () => Fetcher;
  embeddings?: () => EmbeddingProvider | undefined;
  now?: () => Date;
}

export type KnowledgeInput =
  | { kind: "file"; name: string; type: string; bytes: Uint8Array }
  | { kind: "url"; url: string }
  | { kind: "text"; title: string; body: string }
  | { kind: "restore"; source: BundleKnowledge };

export const KnowledgeJsonSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("url"), url: z.url({ protocol: /^https$/ }).max(2048) }),
  z.strictObject({
    kind: z.literal("text"),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(KNOWLEDGE_TEXT_MAX_CHARS),
  }),
]);

export interface KnowledgeSourceView {
  id: string;
  kind: AgentKnowledgeKind;
  title: string;
  mediaType: string | null;
  sourceUrl: string | null;
  bytes: number;
  status: "indexed" | "failed";
  chunks: number;
  flagged: number;
  error: string | null;
  createdAt: string;
}

export function knowledgeView(row: AgentKnowledgeRow): KnowledgeSourceView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    mediaType: row.mediaType,
    sourceUrl: row.sourceUrl,
    bytes: row.bytes,
    status: row.status,
    chunks: row.chunkCount,
    flagged: row.flaggedCount,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

interface Readable {
  title: string;
  text: string;
  mediaType: string | null;
  sourceUrl: string | null;
  bytes: number;
}

type Read =
  | { ok: true; value: Readable }
  | { ok: false; title: string; reason: string; base: Omit<Readable, "text" | "title"> };

function fetchReason(error: unknown): string {
  if (error instanceof FetchBlockedError) {
    if (error.code === "robots") return "The site's robots.txt does not allow reading this page.";
    if (error.code === "blocked_address" || error.code === "dns_failed")
      return "This address cannot be reached from Delegate.";
    return error.message.slice(0, 300);
  }
  return "The page could not be fetched.";
}

async function readSource(services: KnowledgeServices, input: KnowledgeInput): Promise<Read> {
  if (input.kind === "restore")
    return {
      ok: true,
      value: {
        title: input.source.title,
        text: input.source.text.slice(0, KNOWLEDGE_TEXT_MAX_CHARS),
        mediaType: input.source.mediaType,
        sourceUrl: input.source.sourceUrl,
        bytes: input.source.bytes,
      },
    };
  if (input.kind === "text")
    return {
      ok: true,
      value: {
        title: input.title.trim().slice(0, 200),
        text: input.body.trim().slice(0, KNOWLEDGE_TEXT_MAX_CHARS),
        mediaType: "text/plain",
        sourceUrl: null,
        bytes: new TextEncoder().encode(input.body).byteLength,
      },
    };
  if (input.kind === "file") {
    const title = input.name.trim().slice(0, 200) || "Untitled file";
    const extracted = await extractFileText(input);
    const base = { mediaType: input.type || null, sourceUrl: null, bytes: input.bytes.byteLength };
    if (!extracted.ok) return { ok: false, title, reason: extracted.reason, base };
    return {
      ok: true,
      value: { ...base, title, text: extracted.text, mediaType: extracted.mediaType },
    };
  }
  const title = input.url.slice(0, 200);
  const base = { mediaType: null, sourceUrl: input.url, bytes: 0 };
  try {
    const document = await services.fetcher().fetch({ url: input.url });
    const html =
      document.contentType === "text/html" || document.contentType === "application/xhtml+xml";
    const read = html
      ? htmlText(document.text, document.finalUrl)
      : { text: document.text, title: document.finalUrl };
    const text = read.text.trim().slice(0, KNOWLEDGE_TEXT_MAX_CHARS);
    if (text === "") return { ok: false, title, reason: "The page has no readable text.", base };
    return {
      ok: true,
      value: {
        title: (read.title || document.finalUrl).slice(0, 200),
        text,
        mediaType: document.contentType,
        sourceUrl: document.finalUrl,
        bytes: document.bytes,
      },
    };
  } catch (error) {
    return { ok: false, title, reason: fetchReason(error), base };
  }
}

export function knowledgeDocumentUrl(agentId: string, sourceId: string): string {
  return `delegate://knowledge/${agentId}/${sourceId}`;
}

async function embedDocument(
  services: KnowledgeServices,
  store: KnowledgeStore,
  collection: string,
  documentId: string,
): Promise<void> {
  const provider = services.embeddings?.();
  if (provider === undefined) return;
  const chunks = (await store.listChunks(collection)).filter(
    (chunk) => chunk.documentId === documentId && !chunk.flagged,
  );
  if (chunks.length === 0) return;
  const embedded = await embedAll(
    provider,
    chunks.map((chunk) => chunk.text),
    "passage",
    undefined,
    { budgetMs: KNOWLEDGE_EMBED_BUDGET_MS, concurrency: 2 },
  );
  const entries = chunks.flatMap((chunk, index) => {
    const embedding = embedded.vectors[index];
    return embedding === undefined ? [] : [{ chunkId: chunk.chunkId, embedding }];
  });
  if (entries.length > 0) await store.setEmbeddings(entries);
}

export async function addAgentKnowledge(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  input: KnowledgeInput,
  services: KnowledgeServices,
): Promise<AgentKnowledgeRow> {
  const id = newAgentKnowledgeId();
  const read = await readSource(services, input);
  const kind: AgentKnowledgeKind = input.kind === "restore" ? input.source.kind : input.kind;
  if (!read.ok) {
    const failed: AgentKnowledgeDraft = {
      kind,
      title: read.title,
      ...read.base,
      status: "failed",
      chunkCount: 0,
      flaggedCount: 0,
      error: read.reason,
      text: "",
      documentUrl: null,
    };
    return insertAgentKnowledge(app.db, session, agentId, id, failed);
  }
  const source = read.value;
  const collection = agentKnowledgeCollection(agentId);
  const documentUrl =
    kind === "url" && source.sourceUrl !== null
      ? source.sourceUrl
      : knowledgeDocumentUrl(agentId, id);
  const chunks = chunkPage(source.text)
    .slice(0, KNOWLEDGE_MAX_CHUNKS)
    .map((chunk) => ({ ...chunk, flagged: detectInjection(chunk.text) !== undefined }));
  const draft: AgentKnowledgeDraft = {
    kind,
    title: source.title,
    mediaType: source.mediaType,
    sourceUrl: source.sourceUrl,
    bytes: source.bytes,
    status: chunks.length === 0 ? "failed" : "indexed",
    chunkCount: chunks.length,
    flaggedCount: chunks.filter((chunk) => chunk.flagged).length,
    error: chunks.length === 0 ? "No readable text was found." : null,
    text: chunks.length === 0 ? "" : source.text,
    documentUrl: chunks.length === 0 ? null : documentUrl,
  };
  if (chunks.length === 0) return insertAgentKnowledge(app.db, session, agentId, id, draft);
  const existing = await listAgentKnowledge(app.db, session, agentId);
  if (existing.length >= MAX_AGENT_KNOWLEDGE)
    throw new AgentKnowledgeLimitError(MAX_AGENT_KNOWLEDGE);
  const store = services.store(session);
  const stored = await store.putPage({
    collection,
    url: documentUrl,
    title: source.title,
    contentHash: createHash("sha256").update(source.text, "utf8").digest("hex"),
    fetchedAt: (services.now?.() ?? new Date()).toISOString(),
    bytes: source.bytes,
    links: [],
    chunks,
  });
  try {
    const row = await insertAgentKnowledge(app.db, session, agentId, id, draft);
    await embedDocument(services, store, collection, stored.documentId).catch((error: unknown) => {
      console.error("embedding agent knowledge failed", error instanceof Error ? error.name : "");
    });
    return row;
  } catch (error) {
    if (error instanceof AgentKnowledgeLimitError)
      await deleteAgentKnowledge(app.db, session, agentId, id, collection).catch(() => false);
    throw error;
  }
}

export function removeAgentKnowledge(
  app: AppDatabase,
  session: GuestSession,
  agentId: string,
  knowledgeId: string,
): Promise<boolean> {
  return deleteAgentKnowledge(
    app.db,
    session,
    agentId,
    knowledgeId,
    agentKnowledgeCollection(agentId),
  );
}
