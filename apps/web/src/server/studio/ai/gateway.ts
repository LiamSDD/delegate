import modelsConfig from "@config/models.json";
import {
  StudioNotImplementedError,
  type PublicStudioReader,
  type QuotaStore,
  type StudioStore,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import {
  createStudioAiGateway,
  gatewayError,
  gatewayPreflight,
  gatewayResponse,
  runStudioAi,
  type StudioAiGateway,
  type StudioAiGatewayDeps,
  type StudioAiPrompts,
} from "@delegate/runtime/server";

import { isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../../api";
import type { AppDatabase } from "../../db";
import { loadRepoPrompts } from "../../runtime-runner";
import type { GuestSession } from "../../session";
import { requestOrigin, studioClientAddress } from "../http";
import { connectedGithubLogin, studioQuotas, studioReader, studioStore } from "../store";

type Env = Record<string, string | undefined>;

export const AI_GATEWAY_MODEL_TIMEOUT_MS = 45_000;

export interface AiGatewayParts {
  reader: (app: AppDatabase) => Pick<PublicStudioReader, "resolvePublication" | "resolveAiKey">;
  quotas: (app: AppDatabase) => QuotaStore;
  store: (app: AppDatabase, session: GuestSession) => Pick<StudioStore, "getVersion">;
  githubLogin: (app: AppDatabase, session: GuestSession) => Promise<string | undefined>;
  run?: StudioAiGatewayDeps["run"];
}

export const STORE_AI_PARTS: AiGatewayParts = {
  reader: studioReader,
  quotas: studioQuotas,
  store: studioStore,
  githubLogin: connectedGithubLogin,
};

let prompts: StudioAiPrompts | undefined;

function repoPrompts(): StudioAiPrompts {
  prompts ??= loadRepoPrompts();
  return prompts;
}

export function liveAiRunner(env: Env): StudioAiGatewayDeps["run"] {
  return (request) =>
    runStudioAi({
      spec: request.spec,
      feature: request.feature,
      input: request.input,
      env,
      modelsConfig,
      prompts: repoPrompts(),
      signal: AbortSignal.timeout(AI_GATEWAY_MODEL_TIMEOUT_MS),
    });
}

export function studioAiGateway(
  app: AppDatabase,
  deps: Pick<ApiDeps, "secret" | "now">,
  appOrigin: string,
  env: Env,
  parts: AiGatewayParts = STORE_AI_PARTS,
): StudioAiGateway {
  const reader = parts.reader(app);
  const quotas = parts.quotas(app);
  const tokens = createPreviewTokens(deps.secret());
  return createStudioAiGateway({
    appOrigin,
    quotas,
    reader,
    run: parts.run ?? liveAiRunner(env),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    async resolvePreview(token, now) {
      const claims = tokens.verify(token, now);
      if (claims === null) return null;
      const session = { userId: claims.userId, workspaceId: claims.workspaceId };
      const version = await parts
        .store(app, session)
        .getVersion(claims.projectId, claims.versionId);
      if (version === null) return null;
      const login = await parts.githubLogin(app, session);
      return {
        projectId: claims.projectId,
        workspaceId: claims.workspaceId,
        guest: login === undefined,
        spec: version.spec,
      };
    },
  });
}

function notBuilt(): Response {
  return gatewayResponse(
    gatewayError(
      "not_available",
      "AI features are switched on here, but the project store is not built yet.",
    ),
  );
}

export async function serveAiGateway(
  request: Request,
  deps: ApiDeps,
  env: Env,
  parts: AiGatewayParts = STORE_AI_PARTS,
): Promise<Response> {
  if (!isStudioEnabled(env, "aiGateway")) return gatewayResponse(gatewayError("not_available"));
  let gateway: StudioAiGateway;
  try {
    gateway = studioAiGateway(await deps.app(), deps, requestOrigin(request), env, parts);
  } catch (error) {
    if (error instanceof StudioNotImplementedError) return notBuilt();
    throw error;
  }
  try {
    return (await gateway.serve(request, studioClientAddress(request))).response;
  } catch (error) {
    if (error instanceof StudioNotImplementedError) return notBuilt();
    console.error("studio AI gateway failed", error instanceof Error ? error.name : "unknown");
    return gatewayResponse(gatewayError("at_capacity", undefined, 30));
  }
}

export function serveAiPreflight(request: Request, env: Env): Response {
  if (!isStudioEnabled(env, "aiGateway"))
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return gatewayPreflight(request, requestOrigin(request));
}
