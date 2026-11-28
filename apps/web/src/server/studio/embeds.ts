import type { RunEvent } from "@delegate/runtime";
import { systemResolveDns, STUDIO_EMBED_NOT_AVAILABLE } from "@delegate/runtime/server";
import type { ResolveDns } from "@delegate/runtime/security";
import {
  ActivateEmbedRequestSchema,
  CreateEmbedRequestSchema,
  EMBED_COPY,
  EMBED_LIMITS,
  EmbedScanResultSchema,
  STUDIO_EMBED_MISSION_ID,
  UpdateEmbedOriginsRequestSchema,
  type Embed,
  type EmbedScanResult,
  type EmbedStatus,
  type EmbedStoreRefusal,
  type PublicOriginConfig,
} from "@delegate/studio";
import { z } from "zod";

import { type ApiDeps, readJson, retryAfterSeconds } from "../api";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import { appendEvent, createRunRecord, readAllEvents, type RunContext } from "../runs";
import { EMBED_GATE_COPY, embedWriteRefusal } from "./embed-gate";
import { EmbedUrlError, validateDeploymentUrl } from "./embed-url";
import {
  embedApprovalOf,
  embedStore,
  isEmbeddableVersion,
  latestEmbedRun,
  recordEmbedDecision,
  type PendingEmbedApproval,
} from "./embed-store";
import {
  guardStudio,
  requestOrigin,
  studioClientAddress,
  studioError,
  studioSession,
  type StudioSession,
} from "./http";
import { studioPublicOrigin } from "./public-origin";
import { PublicDecisionError } from "./public-store";
import { studioRunnerUnavailable } from "./start-run";

type Env = Record<string, string | undefined>;

export interface EmbedApiOptions {
  resolveDns?: ResolveDns;
}

export const EMBED_API = {
  project: (projectId: string) => `/api/studio/projects/${projectId}/embeds`,
  embed: (embedId: string) => `/api/studio/embeds/${embedId}`,
  decision: (embedId: string) => `/api/studio/embeds/${embedId}/decision`,
  activation: (embedId: string) => `/api/studio/embeds/${embedId}/activation`,
} as const;

export const EmbedDecisionRequestSchema = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(500).optional(),
});

export const EMBED_API_COPY = {
  sameOrigin: EMBED_GATE_COPY.sameOrigin,
  notFound: "No embed with that id is visible to this session.",
  projectNotFound: "No built version of that project is visible to this session.",
  limit: `A project can have at most ${String(EMBED_LIMITS.maxPerProject)} embeds and a workspace ${String(EMBED_LIMITS.maxPerWorkspace)}. Remove one first.`,
  revoked: "This embed was removed. Create a new one instead.",
  nothingToDecide: "There is no embed waiting for your approval.",
  versionNotFound: "No built version with that id in this embed's project.",
  unchanged: "This embed already shows that version.",
  checking: "This embed's files are still being checked. Wait for that to finish, then try again.",
} as const;

export function embedSnippet(publicOrigin: string, embedId: string): string {
  return `<script src="${publicOrigin}/embed.js" data-embed="${embedId}" async></script>`;
}

export type EmbedActivationState =
  "scanning" | "awaiting_approval" | "activating" | "active" | "blocked" | "declined" | "failed";

export interface EmbedApprovalView {
  summary: string;
  consent: string;
  publicOrigin: string;
  origins: string[];
  versionId: string;
  outputHash: string;
  files: number;
  bytes: number;
  paths: string[];
}

export interface EmbedActivationView {
  runId: string;
  versionId: string;
  state: EmbedActivationState;
  scan: EmbedScanResult | null;
  approval: EmbedApprovalView | null;
  error: { code: string; message: string } | null;
}

export interface EmbedView {
  embed: Embed;
  status: EmbedStatus;
  snippet: string;
  url: string | null;
  activation: EmbedActivationView | null;
}

const RunFailedSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export function foldEmbedRun(input: {
  runId: string;
  versionId: string;
  events: readonly RunEvent[];
  approval: PendingEmbedApproval | null;
}): EmbedActivationView {
  const last = (type: RunEvent["type"]) =>
    [...input.events].reverse().find((event) => event.type === type);
  const scanned = last("studio.embed.scanned");
  const parsedScan =
    scanned === undefined ? null : EmbedScanResultSchema.safeParse(stripScan(scanned.payload));
  const scan = parsedScan?.success === true ? parsedScan.data : null;
  const activated = last("studio.embed.activated");
  const failed = last("run.failed");
  const completed = last("run.completed");
  const requested = last("approval.requested");
  const resolved = last("approval.resolved");
  const error =
    failed === undefined
      ? null
      : (RunFailedSchema.safeParse(failed.payload).data?.error ?? {
          code: "failed",
          message: "The run failed.",
        });
  const resolution = (resolved?.payload as { resolution?: string } | undefined)?.resolution;
  const state: EmbedActivationState =
    activated !== undefined
      ? "active"
      : error !== null
        ? error.code === "embed_scan_blocked"
          ? "blocked"
          : "failed"
        : resolution === "rejected" || completed !== undefined
          ? "declined"
          : resolution === "approved" || input.approval?.status === "approved"
            ? "activating"
            : requested !== undefined
              ? "awaiting_approval"
              : "scanning";
  const action = input.approval?.action;
  const approval: EmbedApprovalView | null =
    requested === undefined || action === undefined
      ? null
      : {
          summary: (requested.payload as { summary: string }).summary,
          consent: EMBED_COPY.consent,
          publicOrigin: action.publicOrigin,
          origins: action.origins,
          versionId: action.versionId,
          outputHash: action.outputHash,
          files: action.files,
          bytes: action.bytes,
          paths: action.paths,
        };
  return { runId: input.runId, versionId: input.versionId, state, scan, approval, error };
}

function stripScan(payload: unknown): unknown {
  if (payload === null || typeof payload !== "object") return payload;
  const { scannerVersion, outputHash, verdict, findings } = payload as Record<string, unknown>;
  return { scannerVersion, outputHash, verdict, findings };
}

function publicOriginOf(request: Request, env: Env): PublicOriginConfig {
  return studioPublicOrigin(requestOrigin(request), env);
}

function originUnset(studio: StudioSession): Response {
  return studioError(503, "public_origin_unset", EMBED_COPY.originUnset, {
    headers: studio.headers,
  });
}

async function embedSession(
  request: Request,
  deps: ApiDeps,
  write: boolean,
): Promise<StudioSession | Response> {
  const refused = write ? embedWriteRefusal(request.headers, "any") : null;
  if (refused !== null) return studioError(refused.status, refused.code, refused.message);
  return studioSession(request, deps, { write });
}

async function personSession(request: Request, deps: ApiDeps): Promise<StudioSession | Response> {
  const refused = embedWriteRefusal(request.headers, "person");
  if (refused !== null) return studioError(refused.status, refused.code, refused.message);
  return studioSession(request, deps, { write: true, tokens: false });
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

function refusal(studio: StudioSession, reason: EmbedStoreRefusal): Response {
  const headers = { headers: studio.headers };
  switch (reason) {
    case "not_found":
      return studioError(404, "not_found", EMBED_API_COPY.notFound, headers);
    case "project_limit":
    case "workspace_limit":
      return studioError(429, "embed_limit", EMBED_API_COPY.limit, headers);
    case "revoked":
      return studioError(409, "embed_revoked", EMBED_API_COPY.revoked, headers);
    case "kind_mismatch":
      return studioError(422, "static_only", EMBED_COPY.staticOnly, headers);
    case "storage_full":
      return studioError(507, "storage_full", "This workspace has no storage left.", headers);
    default:
      return studioError(409, "run_active", "The embed could not be changed.", headers);
  }
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((issue) =>
    issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
  );
}

async function activationOf(
  studio: StudioSession,
  embed: Embed,
): Promise<EmbedActivationView | null> {
  if (embed.kind !== "static") return null;
  const run = await latestEmbedRun(studio.app, studio.session, embed.id);
  if (run === null) return null;
  const events = await readAllEvents(studio.app, studio.session.userId, run.runId);
  const approval = await embedApprovalOf(studio.app, studio.session.userId, run.runId);
  return foldEmbedRun({ runId: run.runId, versionId: run.input.versionId, events, approval });
}

function urlOf(embed: Embed, publicOrigin: string): string | null {
  if (embed.status !== "active") return null;
  return embed.kind === "deployment" ? embed.deploymentUrl : `${publicOrigin}/e/${embed.id}/`;
}

async function viewOf(
  studio: StudioSession,
  embed: Embed,
  publicOrigin: string,
  activation?: EmbedActivationView | null,
): Promise<EmbedView> {
  return {
    embed,
    status: embed.status,
    snippet: embedSnippet(publicOrigin, embed.id),
    url: urlOf(embed, publicOrigin),
    activation: activation === undefined ? await activationOf(studio, embed) : activation,
  };
}

function limited(address: string, studio: StudioSession, deps: ApiDeps): Response | null {
  for (const taken of [deps.guestLimiter.take(studio.session.userId), deps.ipLimiter.take(address)])
    if (!taken.ok)
      return studioError(429, "rate_limited", EMBED_COPY.busy, {
        headers: { "Retry-After": retryAfterSeconds(taken.retryAfterMs), ...studio.headers },
      });
  return null;
}

async function scheduleActivation(
  studio: StudioSession,
  ctx: RunContext,
  input: Record<string, unknown>,
  deps: ApiDeps,
  resumeFrom?: readonly RunEvent[],
): Promise<boolean> {
  const mission =
    deps.studioEmbed === undefined ? undefined : await deps.studioEmbed(studio.app, ctx);
  if (mission === undefined) return false;
  deps.schedule(() =>
    executeRun({
      app: studio.app,
      ctx,
      missionId: STUDIO_EMBED_MISSION_ID,
      input,
      runner: deps.runner().run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(studio.app, ctx),
      studioEmbed: mission,
      ...(resumeFrom === undefined ? {} : { resumeFrom }),
    }),
  );
  return true;
}

export interface EmbedRequestMeta {
  appOrigin: string;
  address: string;
}

export async function handleCreateEmbed(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
  options: EmbedApiOptions = {},
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const meta = { appOrigin: requestOrigin(request), address: studioClientAddress(request) };
  if (!studioPublicOrigin(meta.appOrigin, env).enabled) return originUnset(studio);
  if (!z.uuid().safeParse(projectId).success)
    return studioError(404, "not_found", EMBED_API_COPY.projectNotFound, {
      headers: studio.headers,
    });
  const body = await readJson(request);
  if (body instanceof Response) return body;
  return createEmbedForSession(studio, projectId, body.value, deps, env, options, meta);
}

export async function createEmbedForSession(
  studio: StudioSession,
  projectId: string,
  value: unknown,
  deps: ApiDeps,
  env: Env,
  options: EmbedApiOptions,
  meta: EmbedRequestMeta,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const origin = studioPublicOrigin(meta.appOrigin, env);
  if (!origin.enabled) return originUnset(studio);
  if (!z.uuid().safeParse(projectId).success)
    return studioError(404, "not_found", EMBED_API_COPY.projectNotFound, {
      headers: studio.headers,
    });
  const parsed = CreateEmbedRequestSchema.safeParse(value);
  if (!parsed.success)
    return studioError(422, "invalid_request", "The embed request is not valid.", {
      issues: issuesOf(parsed.error),
      headers: studio.headers,
    });
  const tooMany = limited(meta.address, studio, deps);
  if (tooMany !== null) return tooMany;
  const wanted = parsed.data;
  let deploymentUrl: string | null = null;
  if (wanted.kind === "deployment") {
    try {
      deploymentUrl = (
        await validateDeploymentUrl(wanted.deploymentUrl, options.resolveDns ?? systemResolveDns)
      ).href;
    } catch (error: unknown) {
      if (!(error instanceof EmbedUrlError)) throw error;
      return studioError(422, error.problem, error.message, {
        issues: [`deploymentUrl: ${error.message}`],
        headers: studio.headers,
      });
    }
  } else {
    const runner = deps.runner();
    if (runner.execution !== "live") return studioRunnerUnavailable(studio.headers);
  }
  const created = await embedStore(studio.app, studio.session).create({
    projectId,
    kind: wanted.kind,
    versionId: wanted.kind === "static" ? wanted.versionId : null,
    deploymentUrl,
    origins: wanted.origins,
    createdBy: studio.session.userId,
  });
  if (!created.ok) return refusal(studio, created.refusal);
  const embed = created.value;
  if (embed.kind === "deployment" || embed.versionId === null)
    return json(studio, await viewOf(studio, embed, origin.origin, null), 201);
  return startActivation(studio, embed, embed.versionId, deps, origin.origin);
}

export async function handleListEmbeds(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, false);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  if (!origin.enabled) return originUnset(studio);
  const embeds = await embedStore(studio.app, studio.session).listForProject(projectId);
  const views: EmbedView[] = [];
  for (const embed of embeds) views.push(await viewOf(studio, embed, origin.origin));
  return json(studio, { embeds: views, limits: { perProject: EMBED_LIMITS.maxPerProject } });
}

async function loadEmbed(
  studio: StudioSession,
  embedId: string,
): Promise<{ embed: Embed } | { response: Response }> {
  const embed = await embedStore(studio.app, studio.session).get(embedId);
  if (embed?.workspaceId !== studio.session.workspaceId)
    return {
      response: studioError(404, "not_found", EMBED_API_COPY.notFound, {
        headers: studio.headers,
      }),
    };
  return { embed };
}

export async function handleGetEmbed(
  request: Request,
  embedId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, false);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  if (!origin.enabled) return originUnset(studio);
  const found = await loadEmbed(studio, embedId);
  if ("response" in found) return found.response;
  return json(studio, await viewOf(studio, found.embed, origin.origin));
}

export async function handleUpdateEmbedOrigins(
  request: Request,
  embedId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  if (!origin.enabled) return originUnset(studio);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = UpdateEmbedOriginsRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(422, "invalid_request", "The origin list is not valid.", {
      issues: issuesOf(parsed.error),
      headers: studio.headers,
    });
  const found = await loadEmbed(studio, embedId);
  if ("response" in found) return found.response;
  const updated = await embedStore(studio.app, studio.session).updateOrigins(
    embedId,
    parsed.data.origins,
  );
  if (!updated.ok) return refusal(studio, updated.refusal);
  return json(studio, await viewOf(studio, updated.value, origin.origin));
}

async function startActivation(
  studio: StudioSession,
  embed: Embed,
  versionId: string,
  deps: ApiDeps,
  publicOrigin: string,
): Promise<Response> {
  const input = { embedId: embed.id, versionId };
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: STUDIO_EMBED_MISSION_ID,
    input,
    execution: deps.runner().execution,
  });
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  if (!(await scheduleActivation(studio, ctx, input, deps))) {
    await appendEvent(studio.app, ctx, {
      type: "run.failed",
      payload: { error: { ...STUDIO_EMBED_NOT_AVAILABLE } },
    });
    return studioError(501, "not_implemented", STUDIO_EMBED_NOT_AVAILABLE.message, {
      headers: studio.headers,
    });
  }
  const view = await viewOf(studio, embed, publicOrigin, {
    runId,
    versionId,
    state: "scanning",
    scan: null,
    approval: null,
    error: null,
  });
  return json(studio, { ...view, runId }, 202);
}

export async function handleActivateEmbed(
  request: Request,
  embedId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  if (!origin.enabled) return originUnset(studio);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = ActivateEmbedRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(422, "invalid_request", "Send { versionId } of a built version.", {
      issues: issuesOf(parsed.error),
      headers: studio.headers,
    });
  const found = await loadEmbed(studio, embedId);
  if ("response" in found) return found.response;
  const { embed } = found;
  if (embed.status === "revoked") return refusal(studio, "revoked");
  if (embed.kind !== "static") return refusal(studio, "kind_mismatch");
  const { versionId } = parsed.data;
  if (!(await isEmbeddableVersion(studio.app, studio.session, embed, versionId)))
    return studioError(404, "not_found", EMBED_API_COPY.versionNotFound, {
      headers: studio.headers,
    });
  if (embed.status === "active" && embed.versionId === versionId)
    return studioError(409, "unchanged", EMBED_API_COPY.unchanged, { headers: studio.headers });
  const current = await activationOf(studio, embed);
  if (current !== null && (current.state === "scanning" || current.state === "activating"))
    return studioError(409, "run_active", EMBED_API_COPY.checking, { headers: studio.headers });
  if (deps.runner().execution !== "live") return studioRunnerUnavailable(studio.headers);
  const tooMany = limited(studioClientAddress(request), studio, deps);
  if (tooMany !== null) return tooMany;
  return startActivation(studio, embed, versionId, deps, origin.origin);
}

async function recordRevocation(studio: StudioSession, embed: Embed): Promise<void> {
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: STUDIO_EMBED_MISSION_ID,
    input: { embedId: embed.id },
    execution: "live",
  });
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  await appendEvent(studio.app, ctx, {
    type: "studio.embed.revoked",
    payload: { embedId: embed.id },
  });
  await appendEvent(studio.app, ctx, {
    type: "run.completed",
    payload: { summary: "The embed was removed. Its sites show nothing within a minute." },
  });
}

export async function handleRevokeEmbed(
  request: Request,
  embedId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await embedSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  const found = await loadEmbed(studio, embedId);
  if ("response" in found) return found.response;
  let embed = found.embed;
  if (embed.status !== "revoked") {
    const revoked = await embedStore(studio.app, studio.session).setStatus(embedId, "revoked");
    if (!revoked.ok && revoked.refusal !== "revoked") return refusal(studio, revoked.refusal);
    if (revoked.ok) {
      embed = revoked.value;
      await recordRevocation(studio, embed);
    }
  }
  return json(studio, {
    embed,
    status: "revoked",
    snippet: origin.enabled ? embedSnippet(origin.origin, embed.id) : "",
    url: null,
    activation: null,
  } satisfies EmbedView);
}

export async function handleEmbedDecision(
  request: Request,
  embedId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env, "embeds");
  if (off !== null) return off;
  const studio = await personSession(request, deps);
  if (studio instanceof Response) return studio;
  const origin = publicOriginOf(request, env);
  if (!origin.enabled) return originUnset(studio);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = EmbedDecisionRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(
      422,
      "invalid_request",
      'Send { decision: "approved" } or { decision: "rejected" }.',
      { issues: issuesOf(parsed.error), headers: studio.headers },
    );
  const found = await loadEmbed(studio, embedId);
  if ("response" in found) return found.response;
  const { embed } = found;
  const run = await latestEmbedRun(studio.app, studio.session, embedId);
  if (run === null || embed.status === "revoked")
    return studioError(409, "run_active", EMBED_API_COPY.nothingToDecide, {
      headers: studio.headers,
    });
  const ctx: RunContext = {
    runId: run.runId,
    workspaceId: run.workspaceId,
    userId: studio.session.userId,
  };
  const approval = await embedApprovalOf(studio.app, studio.session.userId, run.runId);
  const events = await readAllEvents(studio.app, studio.session.userId, run.runId);
  const current = foldEmbedRun({
    runId: run.runId,
    versionId: run.input.versionId,
    events,
    approval,
  });
  if (approval === null || current.state !== "awaiting_approval" || approval.status !== "pending")
    return studioError(409, "run_active", EMBED_API_COPY.nothingToDecide, {
      headers: studio.headers,
    });
  try {
    await recordEmbedDecision(studio.app, ctx, approval.rowId, {
      decision: parsed.data.decision,
      actor: { type: "guest", id: studio.session.userId },
      ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
    });
  } catch (error: unknown) {
    if (error instanceof PublicDecisionError)
      return error.code === "forbidden"
        ? studioError(403, "not_authorised", "This session cannot decide on this embed.", {
            headers: studio.headers,
          })
        : studioError(409, "run_active", EMBED_API_COPY.nothingToDecide, {
            headers: studio.headers,
          });
    throw error;
  }
  const scheduled = await scheduleActivation(studio, ctx, run.input, deps, events);
  if (!scheduled)
    return studioError(501, "not_implemented", STUDIO_EMBED_NOT_AVAILABLE.message, {
      headers: studio.headers,
    });
  return json(
    studio,
    await viewOf(studio, embed, origin.origin, {
      ...current,
      state: parsed.data.decision === "approved" ? "activating" : "declined",
    }),
  );
}
