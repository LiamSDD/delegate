import { STUDIO_PUBLIC_NOT_AVAILABLE } from "@delegate/runtime/server";
import {
  PUBLIC_LINK_LIMITS,
  STUDIO_PUBLIC_COPY,
  STUDIO_PUBLIC_MISSION_ID,
  type PublicLink,
  type PublicOriginConfig,
  type PublicScanResult,
} from "@delegate/studio";
import type { RunEvent } from "@delegate/runtime";
import { z } from "zod";

import { type ApiDeps, readJson, retryAfterSeconds } from "../api";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import {
  appendEvent,
  createRunRecord,
  getRunRecord,
  readAllEvents,
  type RunContext,
} from "../runs";
import {
  guardStudio,
  requestOrigin,
  studioClientAddress,
  studioError,
  studioSession,
  type StudioSession,
} from "./http";
import { studioPublicOrigin } from "./public-origin";
import {
  listProjectPublicLinks,
  publicApprovalOf,
  PublicDecisionError,
  publicLinkStore,
  recordPublicDecision,
  type PendingPublicApproval,
} from "./public-store";
import { studioRunnerUnavailable } from "./start-run";

type Env = Record<string, string | undefined>;

export const PUBLIC_API = {
  links: (projectId: string) => `/api/studio/projects/${projectId}/public`,
  run: (runId: string) => `/api/studio/public/${runId}`,
  decision: (runId: string) => `/api/studio/public/${runId}/decision`,
  link: (linkId: string) => `/api/studio/public/links/${linkId}`,
} as const;

export const PublishPublicRequestSchema = z.strictObject({ versionId: z.uuid() });
export const PublicDecisionRequestSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(500).optional(),
});

export type PublicRunState =
  | "scanning"
  | "awaiting_approval"
  | "publishing"
  | "published"
  | "blocked"
  | "private"
  | "declined"
  | "failed";

export interface PublicLinkView extends PublicLink {
  url: string;
}

export interface PublicApprovalView {
  summary: string;
  consent: string;
  banner: string;
  origin: string;
  hours: number;
  pages: number;
  files: number;
  bytes: number;
  outputHash: string;
}

export interface PublicRunView {
  runId: string;
  projectId: string;
  versionId: string;
  state: PublicRunState;
  scan: PublicScanResult | null;
  approval: PublicApprovalView | null;
  link: { id: string; slug: string; url: string; expiresAt: string } | null;
  error: { code: string; message: string } | null;
}

export interface PublicLinksView {
  origin: { enabled: true; origin: string } | { enabled: false; message: string };
  copy: { banner: string; consent: string; expiry: string; reports: string };
  limits: { hours: number; livePerGuest: number; publishPerGuestDay: number };
  links: PublicLinkView[];
}

export const PUBLIC_REPORTS_NOTE =
  "Visitors can report a public page; after three reports from different visitors it is taken down, and the project cannot be published again.";

function originOf(request: Request, env: Env): PublicOriginConfig {
  return studioPublicOrigin(requestOrigin(request), env);
}

function guardPublicLinks(request: Request, env: Env): Response | null {
  const off = guardStudio(env, "publicLinks");
  if (off !== null) return off;
  return originOf(request, env).enabled
    ? null
    : studioError(503, "public_origin_unset", STUDIO_PUBLIC_COPY.originUnset);
}

function linkUrl(origin: string, slug: string): string {
  return `${origin}/p/${slug}`;
}

export function foldPublicRun(input: {
  runId: string;
  projectId: string;
  versionId: string;
  origin: string;
  events: readonly RunEvent[];
  approval: PendingPublicApproval | null;
}): PublicRunView {
  const { events } = input;
  const last = (type: RunEvent["type"]) =>
    [...events].reverse().find((event) => event.type === type);
  const scanned = last("studio.public.scanned");
  const scan = scanned === undefined ? null : (scanned.payload as PublicScanResult);
  const published = last("studio.public.published");
  const failed = last("run.failed");
  const completed = last("run.completed");
  const requested = last("approval.requested");
  const resolved = last("approval.resolved");
  const action = input.approval?.action;
  const approval: PublicApprovalView | null =
    requested === undefined || action === undefined
      ? null
      : {
          summary: (requested.payload as { summary: string }).summary,
          consent: STUDIO_PUBLIC_COPY.consent,
          banner: action.banner,
          origin: action.origin,
          hours: action.hours,
          pages: action.pages,
          files: action.files,
          bytes: action.bytes,
          outputHash: action.outputHash,
        };
  const error =
    failed === undefined
      ? null
      : (z
          .object({ error: z.object({ code: z.string(), message: z.string() }) })
          .safeParse(failed.payload).data?.error ?? { code: "failed", message: "The run failed." });
  const publishedPayload = published?.payload as
    { linkId: string; slug: string; expiresAt: string } | undefined;
  const state: PublicRunState =
    publishedPayload !== undefined
      ? "published"
      : error !== null
        ? error.code === "public_scan_blocked"
          ? "blocked"
          : error.code === "public_scan_private_only"
            ? "private"
            : "failed"
        : (resolved?.payload as { resolution?: string } | undefined)?.resolution === "rejected" ||
            completed !== undefined
          ? "declined"
          : requested !== undefined && resolved === undefined
            ? "awaiting_approval"
            : resolved !== undefined || input.approval?.status === "approved"
              ? "publishing"
              : "scanning";
  return {
    runId: input.runId,
    projectId: input.projectId,
    versionId: input.versionId,
    state,
    scan,
    approval,
    link:
      publishedPayload === undefined
        ? null
        : {
            id: publishedPayload.linkId,
            slug: publishedPayload.slug,
            url: linkUrl(input.origin, publishedPayload.slug),
            expiresAt: publishedPayload.expiresAt,
          },
    error,
  };
}

async function browserSession(
  request: Request,
  deps: ApiDeps,
  write: boolean,
): Promise<StudioSession | Response> {
  return studioSession(request, deps, { write, tokens: false });
}

async function scheduleRun(
  studio: StudioSession,
  ctx: RunContext,
  input: Record<string, unknown>,
  deps: ApiDeps,
  address: string,
  resumeFrom?: Awaited<ReturnType<typeof readAllEvents>>,
): Promise<boolean> {
  const base =
    deps.studioPublic === undefined ? undefined : await deps.studioPublic(studio.app, ctx);
  if (base === undefined) return false;
  deps.schedule(() =>
    executeRun({
      app: studio.app,
      ctx,
      missionId: STUDIO_PUBLIC_MISSION_ID,
      input,
      runner: deps.runner().run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(studio.app, ctx),
      studioPublic: { ...base, address },
      ...(resumeFrom === undefined ? {} : { resumeFrom }),
    }),
  );
  return true;
}

function json(studio: StudioSession, body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...studio.headers,
    },
  });
}

async function loadRun(studio: StudioSession, runId: string) {
  const record = await getRunRecord(studio.app, studio.session.userId, runId);
  if (record?.mission !== STUDIO_PUBLIC_MISSION_ID) return null;
  const input = z.object({ projectId: z.uuid(), versionId: z.uuid() }).safeParse(record.input);
  if (!input.success) return null;
  const ctx: RunContext = {
    runId: record.id,
    workspaceId: record.workspaceId,
    userId: studio.session.userId,
  };
  return { record, ctx, input: input.data };
}

async function runView(studio: StudioSession, runId: string, origin: string) {
  const run = await loadRun(studio, runId);
  if (run === null) return null;
  const events = await readAllEvents(studio.app, studio.session.userId, runId);
  const approval = await publicApprovalOf(studio.app, studio.session.userId, runId);
  return {
    run,
    events,
    approval,
    view: foldPublicRun({ runId, ...run.input, origin, events, approval }),
  };
}

export async function handlePublishPublic(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardPublicLinks(request, env);
  if (guarded !== null) return guarded;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  if (!z.uuid().safeParse(projectId).success)
    return studioError(404, "not_found", "No project with that id is visible to this session.");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = PublishPublicRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "Send the version to publish as { versionId }.");
  const address = studioClientAddress(request);
  for (const limited of [
    deps.guestLimiter.take(studio.session.userId),
    deps.ipLimiter.take(address),
  ])
    if (!limited.ok)
      return studioError(429, "rate_limited", "Too many requests. Try again shortly.", {
        headers: { "Retry-After": retryAfterSeconds(limited.retryAfterMs), ...studio.headers },
      });
  const runner = deps.runner();
  if (runner.execution !== "live") return studioRunnerUnavailable(studio.headers);
  const input = { projectId, versionId: parsed.data.versionId };
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: STUDIO_PUBLIC_MISSION_ID,
    input,
    execution: runner.execution,
  });
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  if (!(await scheduleRun(studio, ctx, input, deps, address))) {
    await appendEvent(studio.app, ctx, {
      type: "run.failed",
      payload: { error: { ...STUDIO_PUBLIC_NOT_AVAILABLE } },
    });
    return studioError(501, "not_implemented", STUDIO_PUBLIC_NOT_AVAILABLE.message, {
      headers: studio.headers,
    });
  }
  return json(studio, { runId, status: PUBLIC_API.run(runId) }, 202);
}

export async function handlePublicRun(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardPublicLinks(request, env);
  if (guarded !== null) return guarded;
  const studio = await browserSession(request, deps, false);
  if (studio instanceof Response) return studio;
  const origin = originOf(request, env);
  const found = origin.enabled ? await runView(studio, runId, origin.origin) : null;
  if (found === null) return studioError(404, "not_found", "No public link run with that id.");
  return json(studio, found.view);
}

export async function handlePublicDecision(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardPublicLinks(request, env);
  if (guarded !== null) return guarded;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = PublicDecisionRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(
      400,
      "invalid_request",
      'Send { decision: "approved" } or { decision: "rejected" }.',
    );
  const origin = originOf(request, env);
  const found = origin.enabled ? await runView(studio, runId, origin.origin) : null;
  if (found === null) return studioError(404, "not_found", "No public link run with that id.");
  const { run, approval, view } = found;
  if (approval === null || view.state === "published" || view.error !== null)
    return studioError(
      409,
      "run_active",
      "There is no public link waiting for your approval in this run.",
    );
  if (approval.status === "pending") {
    try {
      await recordPublicDecision(studio.app, run.ctx, approval.rowId, {
        decision: parsed.data.decision,
        actor: { type: "guest", id: studio.session.userId },
        ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
      });
    } catch (error: unknown) {
      if (error instanceof PublicDecisionError)
        return error.code === "forbidden"
          ? studioError(403, "not_authorised", "This session cannot decide on this public link.")
          : studioError(409, "run_active", "This approval was already decided.");
      throw error;
    }
  } else if (approval.status !== "approved") {
    return studioError(409, "run_active", "This approval was already decided.");
  }
  const events = await readAllEvents(studio.app, studio.session.userId, runId);
  const scheduled = await scheduleRun(
    studio,
    run.ctx,
    run.input,
    deps,
    studioClientAddress(request),
    events,
  );
  if (!scheduled)
    return studioError(501, "not_implemented", STUDIO_PUBLIC_NOT_AVAILABLE.message, {
      headers: studio.headers,
    });
  return json(studio, {
    ...view,
    state: parsed.data.decision === "approved" ? "publishing" : "declined",
  } satisfies PublicRunView);
}

export async function handleListPublicLinks(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "publicLinks");
  if (off !== null) return off;
  const origin = originOf(request, env);
  const studio = await browserSession(request, deps, false);
  if (studio instanceof Response) return studio;
  const view: PublicLinksView = {
    origin: origin.enabled
      ? { enabled: true, origin: origin.origin }
      : { enabled: false, message: STUDIO_PUBLIC_COPY.originUnset },
    copy: {
      banner: STUDIO_PUBLIC_COPY.banner,
      consent: STUDIO_PUBLIC_COPY.consent,
      expiry: STUDIO_PUBLIC_COPY.expiry,
      reports: PUBLIC_REPORTS_NOTE,
    },
    limits: {
      hours: PUBLIC_LINK_LIMITS.guestHours,
      livePerGuest: PUBLIC_LINK_LIMITS.livePerGuest,
      publishPerGuestDay: PUBLIC_LINK_LIMITS.publishPerGuestDay,
    },
    links: [],
  };
  if (!origin.enabled) return json(studio, view, 503);
  if (!z.uuid().safeParse(projectId).success) return json(studio, view);
  const links = await listProjectPublicLinks(studio.app, studio.session, projectId);
  return json(studio, {
    ...view,
    links: links.map((link) => ({ ...link, url: linkUrl(origin.origin, link.slug) })),
  });
}

export async function handleRemovePublicLink(
  request: Request,
  linkId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardPublicLinks(request, env);
  if (guarded !== null) return guarded;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const removed = await publicLinkStore(studio.app, studio.session).remove(linkId);
  if (!removed)
    return studioError(404, "not_found", "No live public link with that id in this workspace.");
  return json(studio, { removed: true });
}
