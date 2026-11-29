import { createDbPlaybookStore } from "@delegate/db";
import type { PlaybookStore } from "@delegate/runtime";
import modelsConfig from "@config/models.json";
import { createFetcher } from "@delegate/runtime/security";
import {
  createPinnedFetch,
  loadModelsConfig,
  canSeeImages,
  RESEARCH_MAX_RESPONSE_BYTES,
  resolveEmbeddings,
  systemResolveDns,
} from "@delegate/runtime/server";
import { after } from "next/server";

import { isByokEnabled, isFakeRunnerEnabled, isOwnerModeEnabled, isShipAPrEnabled } from "@/flags";

import type { AgentsDeps } from "./agents/api";
import type { KnowledgeServices } from "./agents/knowledge";
import type { AgentStudioDeps } from "./agents/studio-api";
import { agentLimits } from "./agents/limits";
import type { ApiDeps } from "./api";
import type { ConnectionsDeps } from "./connections-api";
import { defaultOpenEndpoint, loadMissionConnections } from "./connectors";
import { connectedInstallations, githubAppConfig } from "./github-connect";
import {
  assistantStores,
  mirroredKnowledge,
  workspaceAssistants,
  workspaceKnowledge,
} from "./assistants";
import { getAppDatabase } from "./db";
import { createHealthSnapshotLoader } from "./health/snapshot";
import { createScheduler } from "./invocation";
import { createFakeRunner } from "./fake-runner";
import type { MissionRunner } from "./mission-runner";
import { runRegistry } from "./run-registry";
import { createRuntimeRunner, loadRepoPrompts } from "./runtime-runner";
import type { Execution } from "./runs";
import { secretBoxFromEnv } from "./secrets";
import { guestRunLimiter, networkRunLimiter, sessionSecret } from "./session";
import { buildBatchMissionDeps } from "./studio/build-from-api";
import { studioCodeMissionDeps } from "./studio/code-deps";
import { studioMissionDeps } from "./studio/deps";
import { studioEmbedMissionDeps } from "./studio/embed-deps";
import { defaultProjectEnv, type HostingDeps } from "./studio/hosting";
import { studioPublicMissionDeps } from "./studio/public-deps";
import { loadRunCredentials } from "./model-credentials";
import type { ModelSettingsDeps } from "./model-settings-api";
import { settleRunSpend } from "./model-spend";
import { createToolApprovalGate } from "./tool-approval";
import { registerFlowsBundleSection } from "./flows/bundle-section";
import { connectFlowsToProjectData } from "./flows/data-bridge";

export function selectRunner(env: Record<string, string | undefined>): {
  execution: Execution;
  run: MissionRunner;
} {
  if (isFakeRunnerEnabled(env)) return { execution: "simulated", run: createFakeRunner() };
  return {
    execution: "live",
    run: createRuntimeRunner({
      env,
      playbooks: dbPlaybooks,
      knowledge: (scope) =>
        mirroredKnowledge(workspaceKnowledge(getAppDatabase, scope), assistantStores().knowledge),
      assistants: (scope) => workspaceAssistants(getAppDatabase, scope),
      byok: (scope, assigned) =>
        getAppDatabase().then((app) =>
          loadRunCredentials(
            { app, box: secretBoxFromEnv(env), endpoint: modelEndpointPolicy(env) },
            scope,
            new Date(),
            assigned,
          ),
        ),
      settleSpend: (scope, spend) =>
        getAppDatabase().then((app) =>
          settleRunSpend({ app }, { ...scope, ...spend, at: new Date() }),
        ),
      health: healthSnapshot(env),
    }),
  };
}

const healthLoaders = new WeakMap<
  Record<string, string | undefined>,
  ReturnType<typeof createHealthSnapshotLoader>
>();

function healthSnapshot(env: Record<string, string | undefined>) {
  const existing = healthLoaders.get(env);
  if (existing !== undefined) return existing;
  const created = createHealthSnapshotLoader({ app: getAppDatabase, env });
  healthLoaders.set(env, created);
  return created;
}

export async function attachmentVision(
  env: Record<string, string | undefined>,
  scope: { workspaceId: string; userId: string },
): Promise<boolean> {
  const audience = isOwnerModeEnabled(env) ? "owner" : "public-demo";
  const loaded = isByokEnabled(env)
    ? await getAppDatabase().then((app) =>
        loadRunCredentials(
          { app, box: secretBoxFromEnv(env), endpoint: modelEndpointPolicy(env) },
          scope,
          new Date(),
        ),
      )
    : null;
  const byok = loaded === null || "unavailable" in loaded ? undefined : loaded;
  return canSeeImages({ env, audience, byok });
}

export function modelEndpointPolicy(env: Record<string, string | undefined>) {
  return {
    production: env.NODE_ENV === "production",
    selfHostedOwner: isOwnerModeEnabled(env),
    resolveDns: systemResolveDns,
  };
}

export function dbPlaybooks(scope: { workspaceId: string; userId: string }): PlaybookStore {
  const store = () => getAppDatabase().then((app) => createDbPlaybookStore(app.db, scope));
  return {
    read: (key) => store().then((playbooks) => playbooks.read(key)),
    record: (run, options) => store().then((playbooks) => playbooks.record(run, options)),
  };
}

const scheduleInRequest = createScheduler({
  keepAlive: (work) => {
    after(work);
  },
});

export function apiDeps(): ApiDeps {
  connectFlowsToProjectData(getAppDatabase);
  const deps: ApiDeps = {
    app: getAppDatabase,
    secret: sessionSecret,
    guestLimiter: guestRunLimiter(),
    ipLimiter: networkRunLimiter(),
    registry: runRegistry(),
    runner: () => selectRunner(process.env),
    schedule: scheduleInRequest,
    production: process.env.NODE_ENV === "production",
    agentLimits: agentLimits(),
    shipEnabled: isShipAPrEnabled(process.env),
    shipInstallations: connectedInstallations(getAppDatabase),
    studio: (app, ctx) => studioMissionDeps(app, ctx),
    studioCode: (app, ctx) => studioCodeMissionDeps(app, ctx),
    studioPublic: (app, ctx) => studioPublicMissionDeps(app, ctx),
    studioEmbed: (app, ctx) => studioEmbedMissionDeps(app, ctx),
    attachmentVision: (scope) => attachmentVision(process.env, scope),
    connections: (app, ctx) =>
      loadMissionConnections(app, ctx, {
        ...connectorDeps(process.env),
        fallback: createToolApprovalGate({ app, ctx }),
      }),
  };
  deps.buildBatch = (app, ctx) => Promise.resolve(buildBatchMissionDeps(app, ctx, deps));
  return deps;
}

export function hostingDeps(): HostingDeps {
  const api = apiDeps();
  return { api, env: process.env, projectEnv: defaultProjectEnv(api.app) };
}

export function agentsDeps(): AgentsDeps {
  return { api: apiDeps(), env: process.env };
}

export function knowledgeServices(env: Record<string, string | undefined>): KnowledgeServices {
  return {
    store: (session) =>
      mirroredKnowledge(
        workspaceKnowledge(getAppDatabase, {
          userId: session.userId,
          workspaceId: session.workspaceId,
        }),
        assistantStores().knowledge,
      ),
    fetcher: () =>
      createFetcher({
        fetchImpl: createPinnedFetch(systemResolveDns, {
          maxResponseBytes: RESEARCH_MAX_RESPONSE_BYTES,
        }),
        resolveDns: systemResolveDns,
        maxPages: 2,
      }),
    embeddings: () =>
      resolveEmbeddings({
        config: loadModelsConfig(modelsConfig),
        env,
        audience: isOwnerModeEnabled(env) ? "owner" : "public-demo",
        classification: "public",
      }),
  };
}

export function agentStudioDeps(): AgentStudioDeps {
  registerFlowsBundleSection(apiDeps);
  return { ...agentsDeps(), knowledge: () => knowledgeServices(process.env) };
}

export function connectorDeps(env: Record<string, string | undefined>) {
  return {
    production: env.NODE_ENV === "production",
    box: secretBoxFromEnv(env),
    open: defaultOpenEndpoint(),
    readerPrompt: loadRepoPrompts().reader.body,
  };
}

export function connectionsDeps(): ConnectionsDeps {
  return {
    api: apiDeps(),
    connectors: () => connectorDeps(process.env),
    github: () => githubAppConfig(process.env),
    fetch,
  };
}

export function modelSettingsDeps(): ModelSettingsDeps {
  const env = process.env;
  return {
    api: {
      app: getAppDatabase,
      secret: sessionSecret,
      production: env.NODE_ENV === "production",
    },
    env,
    store: (app) => ({
      app,
      box: secretBoxFromEnv(env),
      endpoint: modelEndpointPolicy(env),
    }),
  };
}
