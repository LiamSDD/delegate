import { randomUUID } from "node:crypto";

import modelsConfig from "@config/models.json";
import {
  createStudioAskContext,
  draftStudioPlan,
  enhanceStudioRequest,
  streamStudioChat,
  type PromptFile,
  type StudioProjectContext,
} from "@delegate/runtime/server";
import {
  EnhanceRequestSchema,
  EnhanceResponseSchema,
  StudioChatRequestSchema,
  StudioPlanDraftSchema,
  StudioPlanRequestSchema,
  type KitCatalogue,
  type StudioChatEvent,
  type StudioMissionDeps,
} from "@delegate/studio";
import { z } from "zod";

import { isByokEnabled, isOwnerModeEnabled, isStudioSettingsEnabled } from "@/flags";
import { busyMessage } from "@/lib/busy";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { modelEndpointPolicy } from "../deps";
import { loggableError } from "../log-error";
import { loadRunCredentials } from "../model-credentials";
import { settleRunSpend } from "../model-spend";
import { loadRepoPrompts } from "../runtime-runner";
import { secretBoxFromEnv } from "../secrets";
import { createRateLimiter, type GuestSession, type RateLimiter } from "../session";
import { SSE_HEADERS } from "../sse";
import { resolveGuidance } from "./guidance";
import { msUntil, takeQuotasInOrder } from "../quota";
import {
  guardStudio,
  studioClientAddress,
  studioError,
  studioSession,
  studioUnavailable,
} from "./http";
import { compileVersion, studioParts } from "./projects-api";

type Env = Record<string, string | undefined>;

export const STUDIO_ASKS_PER_HOUR = 60;
const ASK_BODY_BYTES = 48 * 1024;

export const ASK_COPY = {
  busy: "Studio is answering a lot of questions from this browser. Try again in a few minutes.",
  notFound: "No such project in this workspace.",
  notJson: "Send the question as JSON.",
  invalid: "This question is empty or too long.",
  invalidPlan: "Describe what to plan in at least three characters.",
  invalidEnhance: "Write at least three characters to improve.",
  notReady: "Studio is switched on here, but its kit or store is not ready.",
} as const;

export interface StudioAskSession {
  ctx: ReturnType<typeof createStudioAskContext>;
  settle: () => Promise<void>;
}

export interface StudioAskDeps {
  limiter: RateLimiter;
  prompts: () => { studioChat: PromptFile; studioPlan: PromptFile; studioEnhance: PromptFile };
  context: (
    app: AppDatabase,
    session: GuestSession,
    label: string,
    signal: AbortSignal,
  ) => Promise<StudioAskSession | { unavailable: string }>;
}

const holder = globalThis as typeof globalThis & { __delegateStudioAskLimiter?: RateLimiter };

let prompts: ReturnType<typeof loadRepoPrompts> | undefined;

export function studioAskDeps(env: Env = process.env): StudioAskDeps {
  holder.__delegateStudioAskLimiter ??= createRateLimiter({
    limit: STUDIO_ASKS_PER_HOUR,
    windowMs: 3_600_000,
  });
  return {
    limiter: holder.__delegateStudioAskLimiter,
    prompts: () => {
      prompts ??= loadRepoPrompts();
      return {
        studioChat: prompts.studioChat,
        studioPlan: prompts.studioPlan,
        studioEnhance: prompts.studioEnhance,
      };
    },
    context: async (app, session, label, signal) => {
      const scope = { userId: session.userId, workspaceId: session.workspaceId };
      const byok = isByokEnabled(env)
        ? await loadRunCredentials(
            { app, box: secretBoxFromEnv(env), endpoint: modelEndpointPolicy(env) },
            scope,
            new Date(),
          )
        : null;
      if (byok !== null && "unavailable" in byok) return { unavailable: byok.unavailable };
      const spend = { microUsd: 0, tokens: 0 };
      const ctx = createStudioAskContext({
        label,
        env,
        audience: isOwnerModeEnabled(env) ? "owner" : "public-demo",
        modelsConfig,
        latency: "interactive",
        signal,
        ...(byok === null
          ? {}
          : {
              byok,
              onOwnKeyUsage: (used: { microUsd: number; tokens: number }) => {
                spend.microUsd += used.microUsd;
                spend.tokens += used.tokens;
              },
            }),
      });
      return {
        ctx,
        settle: async () => {
          if (byok === null || (spend.microUsd <= 0 && spend.tokens <= 0)) return;
          await settleRunSpend(
            { app },
            {
              ...scope,
              runId: randomUUID(),
              microUsd: spend.microUsd,
              tokens: spend.tokens,
              at: new Date(),
            },
          );
        },
      };
    },
  };
}

async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > ASK_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

interface ProjectScope {
  context: StudioProjectContext | null;
  catalogue: KitCatalogue | undefined;
}

async function projectScope(
  parts: StudioMissionDeps,
  projectId: string | null,
  versionId: string | undefined,
): Promise<ProjectScope | null> {
  const catalogue = parts.compiler.catalogue();
  if (projectId === null) return { context: null, catalogue };
  if (!z.uuid().safeParse(projectId).success) return null;
  const project = await parts.store.getProject(projectId);
  if (project?.status !== "active") return null;
  const version =
    versionId === undefined
      ? await parts.store.headVersion(projectId)
      : await parts.store.getVersion(projectId, versionId);
  if (version === null) return null;
  const { compiled } = await compileVersion(parts, version);
  return {
    catalogue,
    context: {
      spec: version.spec,
      files: compiled.ok
        ? compiled.files.map((file) => ({
            path: file.path,
            mediaType: file.mediaType,
            sha256: file.sha256,
            bytes: file.bytes,
          }))
        : [],
      checks: version.checks,
      versionNumber: version.number,
      catalogue,
    },
  };
}

function frame(event: StudioChatEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function chatStream(
  events: AsyncGenerator<StudioChatEvent>,
  controller: AbortController,
  settle: () => Promise<void>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let settled = false;
  const finish = async () => {
    if (settled) return;
    settled = true;
    await settle().catch((error: unknown) => {
      console.error("studio chat spend failed", loggableError(error));
    });
  };
  return new ReadableStream<Uint8Array>({
    async pull(stream) {
      try {
        const next = await events.next();
        if (next.done === true) {
          await finish();
          stream.close();
          return;
        }
        stream.enqueue(encoder.encode(frame(next.value)));
      } catch (error: unknown) {
        if (!controller.signal.aborted) console.error("studio chat failed", loggableError(error));
        stream.enqueue(
          encoder.encode(frame({ type: "refusal", message: "The answer stream failed." })),
        );
        await finish();
        stream.close();
      }
    },
    async cancel() {
      controller.abort(new Error("client disconnected"));
      await events.return(undefined);
      await finish();
    },
  });
}

interface AskOpened {
  app: AppDatabase;
  session: GuestSession;
  headers: Record<string, string>;
  parts: StudioMissionDeps;
  body: unknown;
}

async function openAsk(
  request: Request,
  deps: ApiDeps,
  ask: StudioAskDeps,
  env: Env,
): Promise<AskOpened | Response> {
  const guarded = guardStudio(env);
  if (guarded !== null) return guarded;
  if (!isStudioSettingsEnabled(env, "modes")) return studioUnavailable();
  const studio = await studioSession(request, deps, { write: true, mint: false });
  if (studio instanceof Response) return studio;
  const body = await readJson(request);
  if (body === undefined)
    return studioError(400, "invalid_request", ASK_COPY.notJson, { headers: studio.headers });
  const quota = ask.limiter.take(studio.session.userId);
  if (!quota.ok)
    return studioError(429, "rate_limited", ASK_COPY.busy, {
      headers: {
        ...studio.headers,
        "Retry-After": String(Math.max(1, Math.ceil(quota.retryAfterMs / 1000))),
      },
    });
  const shared = await takeQuotasInOrder(studio.app, [
    { scope: "ask.ip.hour", subject: studioClientAddress(request) },
    { scope: "ask.global.minute", subject: "all" },
  ]);
  if (!shared.allowed) {
    const waitMs = msUntil(shared.resetsAt);
    return studioError(429, "rate_limited", busyMessage(waitMs), {
      headers: { ...studio.headers, "Retry-After": String(Math.ceil(waitMs / 1000)) },
    });
  }
  const parts = await studioParts(studio.app, studio.session, deps);
  if (parts === undefined)
    return studioError(503, "not_available", ASK_COPY.notReady, { headers: studio.headers });
  return { app: studio.app, session: studio.session, headers: studio.headers, parts, body };
}

export async function handleStudioChat(
  request: Request,
  projectId: string | null,
  deps: ApiDeps,
  ask: StudioAskDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await openAsk(request, deps, ask, env);
  if (opened instanceof Response) return opened;
  const parsed = StudioChatRequestSchema.safeParse(opened.body);
  if (!parsed.success)
    return studioError(400, "invalid_request", ASK_COPY.invalid, { headers: opened.headers });
  const scope = await projectScope(opened.parts, projectId, parsed.data.versionId);
  if (scope === null)
    return studioError(404, "not_found", ASK_COPY.notFound, { headers: opened.headers });
  const guided = await resolveGuidance(opened.app, opened.session, {
    projectId,
    text: parsed.data.question,
  });
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal]);
  const session = await ask.context(opened.app, opened.session, projectId ?? "home", signal);
  if ("unavailable" in session)
    return studioError(503, "not_available", session.unavailable, { headers: opened.headers });
  const events = streamStudioChat({
    ctx: session.ctx,
    prompt: ask.prompts().studioChat,
    question: guided.text,
    history: parsed.data.history,
    project: scope.context,
    guidance: guided.guidance,
  });
  return new Response(chatStream(events, controller, session.settle), {
    status: 200,
    headers: { ...SSE_HEADERS, ...opened.headers, "X-Robots-Tag": "noindex, nofollow" },
  });
}

export async function handleStudioPlan(
  request: Request,
  projectId: string | null,
  deps: ApiDeps,
  ask: StudioAskDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await openAsk(request, deps, ask, env);
  if (opened instanceof Response) return opened;
  const parsed = StudioPlanRequestSchema.safeParse(opened.body);
  if (!parsed.success)
    return studioError(400, "invalid_request", ASK_COPY.invalidPlan, { headers: opened.headers });
  const scope = await projectScope(opened.parts, projectId, undefined);
  if (scope === null)
    return studioError(404, "not_found", ASK_COPY.notFound, { headers: opened.headers });
  const guided = await resolveGuidance(opened.app, opened.session, {
    projectId,
    text: parsed.data.request,
  });
  const session = await ask.context(
    opened.app,
    opened.session,
    projectId ?? "home",
    request.signal,
  );
  if ("unavailable" in session)
    return studioError(503, "not_available", session.unavailable, { headers: opened.headers });
  try {
    const result = await draftStudioPlan({
      ctx: session.ctx,
      prompt: ask.prompts().studioPlan,
      request: guided.text,
      project: scope.context,
      catalogue: scope.catalogue,
      guidance: guided.guidance,
    });
    if (!result.ok)
      return studioError(503, "not_available", result.message, { headers: opened.headers });
    return Response.json(
      StudioPlanDraftSchema.parse({
        plan: result.plan,
        servedBy: result.servedBy,
        skills: result.skills,
      }),
      { status: 200, headers: { "Cache-Control": "no-store", ...opened.headers } },
    );
  } finally {
    await session.settle().catch((error: unknown) => {
      console.error("studio plan spend failed", loggableError(error));
    });
  }
}

export async function handleStudioEnhance(
  request: Request,
  deps: ApiDeps,
  ask: StudioAskDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await openAsk(request, deps, ask, env);
  if (opened instanceof Response) return opened;
  const parsed = EnhanceRequestSchema.safeParse(opened.body);
  if (!parsed.success)
    return studioError(400, "invalid_request", ASK_COPY.invalidEnhance, {
      headers: opened.headers,
    });
  const projectId = parsed.data.projectId ?? null;
  const scope = await projectScope(opened.parts, projectId, undefined);
  if (scope === null)
    return studioError(404, "not_found", ASK_COPY.notFound, { headers: opened.headers });
  const session = await ask.context(
    opened.app,
    opened.session,
    projectId ?? "home",
    request.signal,
  );
  if ("unavailable" in session)
    return studioError(503, "not_available", session.unavailable, { headers: opened.headers });
  try {
    const result = await enhanceStudioRequest({
      ctx: session.ctx,
      prompt: ask.prompts().studioEnhance,
      request: parsed.data.text,
      project: scope.context,
      catalogue: scope.catalogue,
    });
    if (!result.ok)
      return studioError(503, "not_available", result.message, { headers: opened.headers });
    return Response.json(EnhanceResponseSchema.parse({ text: result.text, notes: result.notes }), {
      status: 200,
      headers: { "Cache-Control": "no-store", ...opened.headers },
    });
  } finally {
    await session.settle().catch((error: unknown) => {
      console.error("studio enhance spend failed", loggableError(error));
    });
  }
}
