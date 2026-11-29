import { recordLinkAccess } from "@delegate/db/studio-settings";
import {
  PublicationSlugSchema,
  type PreviewClaims,
  type ProjectSpec,
  type ProjectCompiler,
  type PublicStudioReader,
  type PublishGate,
  type QuotaStore,
  type SpecChecker,
  type StudioStore,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { isStudioEnabled } from "@/flags";
import {
  contentBasePath,
  contentOrigin,
  contentResponse,
  decideHostedContent,
  decidePreviewContent,
  CONTENT_MESSAGES,
  type ContentOutcome,
  type ContentRequest,
} from "@/lib/studio-preview/content";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { runDraftSpec } from "./draft";
import { requestOrigin } from "./http";
import { studioQuotas, studioReader, studioStore } from "./store";

type Env = Record<string, string | undefined>;

export interface StudioContentParts {
  store: (app: AppDatabase, session: { userId: string; workspaceId: string }) => StudioStore;
  reader: (app: AppDatabase) => PublicStudioReader;
  quotas: (app: AppDatabase) => QuotaStore;
  compiler: () => ProjectCompiler;
  checker: (compiler: ProjectCompiler) => SpecChecker;
  gate: () => PublishGate;
  now: () => Date;
  linkAccess?: (app: AppDatabase, slug: string) => Promise<{ visible: boolean }>;
  draft?: (
    app: AppDatabase,
    claims: PreviewClaims,
    store: StudioStore,
  ) => Promise<ProjectSpec | null>;
}

export const STUDIO_CONTENT_PARTS: StudioContentParts = {
  store: studioStore,
  reader: studioReader,
  quotas: studioQuotas,
  compiler: createKitCompiler,
  checker: (compiler) => createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
  gate: createPublishGate,
  now: () => new Date(),
  linkAccess: (app, slug) => recordLinkAccess(app.db, slug, false),
  draft: async (app, claims, store) => {
    if (claims.runId === undefined) return null;
    const draft = await runDraftSpec(app, claims, store, claims.projectId, claims.runId);
    return draft?.baseVersionId === claims.versionId ? draft.spec : null;
  },
};

function contentRequest(request: Request, segments: readonly string[] | undefined): ContentRequest {
  return {
    method: request.method,
    secFetchDest: request.headers.get("sec-fetch-dest"),
    segments,
  };
}

function attempt(read: () => string): string | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function originOf(request: Request): string {
  return contentOrigin([
    attempt(() => requestOrigin(request)),
    attempt(() => new URL(request.url).origin),
  ]);
}

const FLAG_OFF: ContentOutcome = {
  type: "refusal",
  status: 404,
  guard: "flag",
  message: CONTENT_MESSAGES.flag,
};

export async function previewContentOutcome(
  request: Request,
  token: string,
  path: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app" | "secret">,
  env: Env = process.env,
  parts: StudioContentParts = STUDIO_CONTENT_PARTS,
): Promise<ContentOutcome> {
  if (!isStudioEnabled(env)) return FLAG_OFF;
  let tokens: ReturnType<typeof createPreviewTokens>;
  try {
    tokens = createPreviewTokens(deps.secret());
  } catch {
    return {
      type: "refusal",
      status: 503,
      guard: "unavailable",
      message: CONTENT_MESSAGES.unavailable,
    };
  }
  const draft = parts.draft;
  return decidePreviewContent(token, contentRequest(request, path), {
    tokens,
    store: async (session) => parts.store(await deps.app(), session),
    compiler: parts.compiler,
    now: parts.now,
    ...(draft === undefined
      ? {}
      : { draft: async (claims, store) => draft(await deps.app(), claims, store) }),
  });
}

export async function hostedContentOutcome(
  request: Request,
  slug: string,
  path: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app">,
  env: Env = process.env,
  parts: StudioContentParts = STUDIO_CONTENT_PARTS,
): Promise<ContentOutcome> {
  if (!isStudioEnabled(env, "sharing")) return FLAG_OFF;
  return decideHostedContent(slug, contentRequest(request, path), {
    reader: async () => parts.reader(await deps.app()),
    quotas: async () => parts.quotas(await deps.app()),
    compiler: parts.compiler,
    checker: parts.checker,
    gate: parts.gate,
    now: parts.now,
  });
}

export async function handlePreviewContent(
  request: Request,
  token: string,
  path: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app" | "secret">,
  env: Env = process.env,
  parts: StudioContentParts = STUDIO_CONTENT_PARTS,
): Promise<Response> {
  const outcome = await previewContentOutcome(request, token, path, deps, env, parts);
  return contentResponse(outcome, {
    origin: originOf(request),
    basePath: contentBasePath("preview", token),
    hosted: false,
    method: request.method,
  });
}

export async function handleHostedContent(
  request: Request,
  slug: string,
  path: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app">,
  env: Env = process.env,
  parts: StudioContentParts = STUDIO_CONTENT_PARTS,
): Promise<Response> {
  if (
    parts.linkAccess !== undefined &&
    isStudioEnabled(env, "sharing") &&
    PublicationSlugSchema.safeParse(slug).success
  ) {
    const access = await parts.linkAccess(await deps.app(), slug);
    if (!access.visible)
      return new Response("This page is not available.\n", {
        status: 404,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
      });
  }
  const outcome = await hostedContentOutcome(request, slug, path, deps, env, parts);
  return contentResponse(outcome, {
    origin: originOf(request),
    basePath: contentBasePath("hosted", slug),
    hosted: true,
    method: request.method,
  });
}
