import { agentKnowledgeTexts } from "@delegate/db/custom-agents";
import { modelCredentials, withTenant } from "@delegate/db";
import {
  AGENT_BUNDLE_FORMAT,
  AGENT_BUNDLE_SCHEMA_VERSION,
  AGENT_BUNDLE_SECTION_NAME,
  type AgentBundle,
  AgentBundleSchema,
  type AgentSpec,
  AgentSpecSchema,
  exportedModel,
  importedModel,
  portableSpec,
} from "@delegate/runtime";
import { eq } from "drizzle-orm";
import type { z } from "zod";

import { listConnectors } from "../connectors";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { AgentApiError, parseAgentSpec, storeCall } from "./api";
import { addAgentKnowledge, type KnowledgeServices } from "./knowledge";
import { agentStore, type CustomAgent } from "./store";

export const AGENT_BUNDLE_MAX_BYTES = 8 * 1024 * 1024;

export interface AgentBundleContext {
  app: AppDatabase;
  session: GuestSession;
  agentId: string;
}

export interface AgentBundleSection {
  exportFor(context: AgentBundleContext): Promise<unknown>;
  importInto(context: AgentBundleContext, data: unknown): Promise<void>;
}

const holder = globalThis as typeof globalThis & {
  __delegateAgentBundleSections?: Map<string, AgentBundleSection>;
};

function sections(): Map<string, AgentBundleSection> {
  holder.__delegateAgentBundleSections ??= new Map();
  return holder.__delegateAgentBundleSections;
}

export function registerAgentBundleSection(name: string, section: AgentBundleSection): void {
  if (!AGENT_BUNDLE_SECTION_NAME.test(name))
    throw new Error(`Agent bundle section names are lowercase kebab-case: ${name}`);
  sections().set(name, section);
}

export function unregisterAgentBundleSection(name: string): void {
  sections().delete(name);
}

export async function exportAgentBundle(
  app: AppDatabase,
  session: GuestSession,
  agent: CustomAgent,
  now: Date,
): Promise<AgentBundle> {
  const knowledge = await agentKnowledgeTexts(app.db, session, agent.id);
  const extra: Record<string, unknown> = {};
  for (const [name, section] of sections()) {
    const data = await section.exportFor({ app, session, agentId: agent.id });
    if (data !== undefined) extra[name] = data;
  }
  const model = exportedModel(agent.spec.model);
  return AgentBundleSchema.parse({
    format: AGENT_BUNDLE_FORMAT,
    schemaVersion: AGENT_BUNDLE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    agent: { spec: portableSpec(agent.spec), ...(model === undefined ? {} : { model }) },
    knowledge: knowledge.map((row) => ({
      kind: row.kind,
      title: row.title,
      mediaType: row.mediaType,
      sourceUrl: row.sourceUrl?.startsWith("https://") === true ? row.sourceUrl : null,
      bytes: row.bytes,
      text: row.text,
    })),
    sections: extra,
  });
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 12)
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`);
}

async function usableCredentials(app: AppDatabase, session: GuestSession) {
  const rows = await withTenant(app.db, session.userId, (tx) =>
    tx
      .select({
        id: modelCredentials.id,
        providerId: modelCredentials.providerId,
        lastStatus: modelCredentials.lastStatus,
        expiresAt: modelCredentials.expiresAt,
      })
      .from(modelCredentials)
      .where(eq(modelCredentials.workspaceId, session.workspaceId)),
  );
  const now = Date.now();
  return rows.map((row) => ({
    id: row.id,
    providerId: row.providerId,
    usable:
      (row.lastStatus === null || row.lastStatus === "valid") &&
      (row.expiresAt === null || row.expiresAt.getTime() > now),
  }));
}

export interface ImportedAgent {
  agent: CustomAgent;
  notes: string[];
}

async function localSpec(
  app: AppDatabase,
  session: GuestSession,
  bundle: AgentBundle,
  notes: string[],
): Promise<AgentSpec> {
  const parsed = AgentSpecSchema.safeParse({ ...bundle.agent.spec, model: { kind: "free" } });
  if (!parsed.success)
    throw new AgentApiError("invalid_request", "The agent in this file is not valid.", {
      issues: issuesOf(parsed.error),
    });
  const spec = parsed.data;
  const connectors = new Set((await listConnectors(app, session)).map((row) => row.id));
  const tools = spec.tools.filter(
    (tool) => tool.kind !== "connector" || connectors.has(tool.connectorId),
  );
  if (tools.length < spec.tools.length)
    notes.push(
      `${String(spec.tools.length - tools.length)} connector tool source(s) are not connected in this workspace and were left out.`,
    );
  const knowledge = spec.knowledge.filter((source) => source.kind !== "assistant");
  if (knowledge.length < spec.knowledge.length)
    notes.push("Assistants built in the other workspace were left out; website sources stay.");
  const model = importedModel(bundle.agent.model, await usableCredentials(app, session));
  if (bundle.agent.model?.kind === "own" && model.kind === "free")
    notes.push(
      "This workspace has no saved key for the agent's model, so it runs on the free models until you pick one.",
    );
  if (spec.share?.public === true) notes.push("Public sharing is off until you turn it on again.");
  return parseAgentSpec({
    ...spec,
    tools,
    knowledge,
    model,
    ...(spec.share === undefined ? {} : { share: { public: false } }),
  });
}

async function createWithFreeSlug(
  app: AppDatabase,
  session: GuestSession,
  spec: AgentSpec,
): Promise<CustomAgent> {
  const store = agentStore(app, session);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = attempt === 0 ? "" : `-${String(attempt + 1)}`;
    const slug = `${spec.slug.slice(0, 48 - suffix.length)}${suffix}`;
    try {
      return await storeCall(() => store.create({ ...spec, slug }));
    } catch (error) {
      if (error instanceof AgentApiError && error.code === "slug_taken") continue;
      throw error;
    }
  }
  throw new AgentApiError("slug_taken", "Rename the agent in the file: its slug is already used.");
}

export async function importAgentBundle(
  app: AppDatabase,
  session: GuestSession,
  raw: unknown,
  deps: { knowledge: () => KnowledgeServices },
): Promise<ImportedAgent> {
  const parsed = AgentBundleSchema.safeParse(raw);
  if (!parsed.success)
    throw new AgentApiError("invalid_request", "This file is not a Delegate agent export.", {
      issues: issuesOf(parsed.error),
    });
  const bundle = parsed.data;
  const notes: string[] = [];
  const spec = await localSpec(app, session, bundle, notes);
  const agent = await createWithFreeSlug(app, session, spec);
  if (agent.slug !== bundle.agent.spec.slug)
    notes.push(`The slug was taken here, so the agent is saved as ${agent.slug}.`);
  const services = deps.knowledge();
  let failed = 0;
  for (const source of bundle.knowledge) {
    const row = await addAgentKnowledge(
      app,
      session,
      agent.id,
      { kind: "restore", source },
      services,
    );
    if (row.status === "failed") failed += 1;
  }
  if (failed > 0) notes.push(`${String(failed)} knowledge source(s) could not be indexed again.`);
  for (const [name, data] of Object.entries(bundle.sections)) {
    const section = sections().get(name);
    if (section === undefined) {
      notes.push(`The ${name} section is not supported here and was skipped.`);
      continue;
    }
    await section.importInto({ app, session, agentId: agent.id }, data);
  }
  return { agent, notes };
}
