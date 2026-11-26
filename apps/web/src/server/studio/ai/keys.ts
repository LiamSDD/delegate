import {
  CreateAiKeyRequestSchema,
  EXPORT_AI_CONFIG_PATH,
  exportAiConfig,
  quotaLimit,
  STUDIO_COPY,
  StudioNotImplementedError,
  type ExportAiConfig,
  type QuotaStore,
  type StudioStore,
} from "@delegate/studio";
import { newAiKey } from "@delegate/studio/node";
import { ASSISTANT_LIMITS, aiUsageToday } from "@delegate/runtime/server";
import { z } from "zod";

import type { ApiDeps } from "../../api";
import type { AppDatabase } from "../../db";
import type { GuestSession } from "../../session";
import {
  guardStudio,
  requestOrigin,
  studioError,
  studioNotImplemented,
  studioSession,
} from "../http";
import { connectedGithubLogin, studioQuotas, studioStore } from "../store";
import {
  AI_KEYS_PER_PROJECT,
  AiKeyCreatedSchema,
  AiKeysViewSchema,
  RevokeAiKeyRequestSchema,
  type AiUsageView,
} from "./views";

type Env = Record<string, string | undefined>;

export interface AiKeyParts {
  store: (app: AppDatabase, session: GuestSession) => StudioStore;
  quotas: (app: AppDatabase) => QuotaStore;
  githubLogin: (app: AppDatabase, session: GuestSession) => Promise<string | undefined>;
  newKey?: typeof newAiKey;
}

export const STORE_KEY_PARTS: AiKeyParts = {
  store: studioStore,
  quotas: studioQuotas,
  githubLogin: connectedGithubLogin,
};

const MAX_BODY_BYTES = 4_096;

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function issues(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`.slice(0, 200));
}

export function exportConfigFor(
  origin: string,
  projectId: string,
  key: string,
): { config: ExportAiConfig | null; note: string | null } {
  if (!origin.startsWith("https://"))
    return {
      config: null,
      note: `${EXPORT_AI_CONFIG_PATH} needs an https deployment of Delegate, so it is not filled in on ${origin}. Use the key with a deployment served over https.`,
    };
  try {
    return { config: exportAiConfig({ origin, projectId, key }), note: null };
  } catch {
    return { config: null, note: `${EXPORT_AI_CONFIG_PATH} could not be filled in for ${origin}.` };
  }
}

async function usageView(
  quotas: QuotaStore,
  projectId: string,
  guest: boolean,
): Promise<AiUsageView> {
  const today = await aiUsageToday(quotas, { projectId, guest });
  const minute = await quotas.take({
    scope: "ai.global.minute",
    subject: "gateway",
    limit: 1,
    windowSeconds: 60,
    cost: 2,
  });
  return {
    guest,
    today: { used: today.used, limit: today.limit },
    resetsAt: today.resetsAt,
    perAddress: {
      minute: quotaLimit("ai.key-ip.minute", guest),
      hour: quotaLimit("ai.ip.hour", guest),
    },
    shared: {
      minute: quotaLimit("ai.global.minute", guest),
      day: quotaLimit("ai.global.day", guest),
      usedThisMinute: minute.used,
    },
    assistantInputMax: ASSISTANT_LIMITS.inputChars,
  };
}

const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

export async function serveAiKeys(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env,
  parts: AiKeyParts = STORE_KEY_PARTS,
): Promise<Response> {
  const off = guardStudio(env, "aiGateway");
  if (off !== null) return off;
  if (!z.uuid().safeParse(projectId).success)
    return studioError(404, "not_found", "There is no such project.");
  const method = request.method.toUpperCase();
  if (!["GET", "POST", "DELETE"].includes(method))
    return studioError(400, "invalid_request", "Use GET, POST or DELETE.");
  const auth = await studioSession(request, deps, { write: method !== "GET" });
  if (auth instanceof Response) return auth;
  const headers = { ...PRIVATE, ...auth.headers };
  let store: StudioStore;
  let quotas: QuotaStore;
  try {
    store = parts.store(auth.app, auth.session);
    quotas = parts.quotas(auth.app);
  } catch (error) {
    if (error instanceof StudioNotImplementedError)
      return studioNotImplemented("the project store");
    throw error;
  }
  const project = await store.getProject(projectId);
  if (project === null) return studioError(404, "not_found", "There is no such project.");
  const guest = (await parts.githubLogin(auth.app, auth.session)) === undefined;

  if (method === "GET") {
    const view = AiKeysViewSchema.parse({
      keys: await store.listAiKeys(projectId),
      usage: await usageView(quotas, projectId, guest),
      keyLimit: AI_KEYS_PER_PROJECT,
      followsHead: STUDIO_COPY.aiKeyFollowsHead,
      checkedAt: (deps.now?.() ?? new Date()).toISOString(),
    });
    return Response.json(view, { headers });
  }

  const body = await readJson(request);
  if (method === "DELETE") {
    const parsed = RevokeAiKeyRequestSchema.safeParse(body);
    if (!parsed.success)
      return studioError(400, "invalid_request", "Name the key to revoke.", {
        issues: issues(parsed.error),
      });
    const owned = (await store.listAiKeys(projectId)).some((key) => key.id === parsed.data.keyId);
    if (!owned || !(await store.revokeAiKey(parsed.data.keyId)))
      return studioError(404, "not_found", "This project has no such key.");
    return new Response(null, { status: 204, headers });
  }

  const parsed = CreateAiKeyRequestSchema.safeParse(body);
  if (!parsed.success)
    return studioError(
      400,
      "invalid_request",
      "A key needs one to three https origins, such as https://www.example.com, and nothing else.",
      { issues: issues(parsed.error) },
    );
  const appOrigin = requestOrigin(request);
  const origins = [...new Set(parsed.data.origins)];
  if (origins.includes(appOrigin))
    return studioError(
      400,
      "invalid_request",
      "Delegate's own pages use the preview and share credentials; a key is for the sites you export.",
    );
  const live = (await store.listAiKeys(projectId)).filter(
    (key) =>
      key.revokedAt === null &&
      (key.expiresAt === null ||
        Date.parse(key.expiresAt) > (deps.now?.() ?? new Date()).getTime()),
  );
  if (live.length >= AI_KEYS_PER_PROJECT)
    return studioError(
      409,
      "limit_reached",
      `A project can have ${String(AI_KEYS_PER_PROJECT)} live keys. Revoke one to create another.`,
    );
  const minted = (parts.newKey ?? newAiKey)();
  const created = await store.createAiKey({
    projectId,
    prefix: minted.prefix,
    keyHash: minted.keyHash,
    origins,
    expiresAt: project.expiresAt === null ? null : new Date(project.expiresAt),
  });
  if (!created.ok)
    return created.refusal === "not_found"
      ? studioError(404, "not_found", "There is no such project.")
      : studioError(403, "not_authorised", "This workspace cannot create keys for this project.");
  const filled = exportConfigFor(appOrigin, projectId, minted.key);
  const view = AiKeyCreatedSchema.parse({
    key: created.value,
    secret: minted.key,
    config: filled.config,
    configPath: EXPORT_AI_CONFIG_PATH,
    configNote: filled.note,
    followsHead: STUDIO_COPY.aiKeyFollowsHead,
  });
  return Response.json(view, { status: 201, headers });
}
