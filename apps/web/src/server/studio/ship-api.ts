import {
  loadDatasetTables,
  PUBLICATION_SLUG_PATTERN,
  ReportRequestSchema,
  retryAfterSeconds,
  STUDIO_COPY,
  STUDIO_QUOTAS,
  STUDIO_SHIP_MISSION_ID,
  StartShipRequestSchema,
  StudioNotImplementedError,
  StudioShipDecisionRequestSchema,
  StudioShipInputSchema,
  type ProjectCompiler,
  type PublicStudioReader,
  type QuotaStore,
  type SpecChecker,
  type StudioStore,
} from "@delegate/studio";
import { reporterHash } from "@delegate/studio/node";
import { createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";
import { z } from "zod";

import { buildExport, contentDisposition } from "@/lib/studio-ship/export";
import { foldShipRun, type ShipRunView } from "@/lib/studio-ship/run-view";
import { stackblitzForm } from "@/lib/studio-ship/stackblitz";

import { type ApiDeps, isSameOrigin, readJson } from "../api";
import type { AppDatabase } from "../db";
import { reviveOrSweep } from "../durable";
import { getRunRecord, isTerminalEventType, readAllEvents, type RunContext } from "../runs";
import type { GuestSession } from "../session";
import {
  guardStudio,
  requestOrigin,
  studioClientAddress,
  studioError,
  studioNotImplemented,
  studioSession,
  type StudioSession,
} from "./http";
import {
  pendingStudioShipApproval,
  recordStudioShipDecision,
  StudioShipDecisionError,
} from "./ship-approval";
import { startStudioRun } from "./start-run";
import { studioQuotas, studioReader, studioStore } from "./store";

type Env = Record<string, string | undefined>;

export interface StudioShipParts {
  store: (app: AppDatabase, session: GuestSession) => StudioStore;
  reader: (app: AppDatabase) => PublicStudioReader;
  quotas: (app: AppDatabase) => QuotaStore;
  compiler: () => ProjectCompiler;
  checker: (compiler: ProjectCompiler) => SpecChecker;
}

export const STUDIO_SHIP_PARTS: StudioShipParts = {
  store: studioStore,
  reader: studioReader,
  quotas: studioQuotas,
  compiler: createKitCompiler,
  checker: (compiler) => createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
};

const SHIP_FEATURES = { share: "sharing", pull_request: "pullRequests" } as const;

export const SHIP_API_COPY = {
  exportQuota: `This workspace has downloaded as often as one hour allows (${String(STUDIO_QUOTAS["export.workspace.hour"].limit)}). Try again shortly.`,
  reportQuota: "You have sent as many reports today as one visitor may. Thank you.",
  reported:
    "Thank you. A page is taken down when several visitors report it, and Delegate's operator reviews every takedown.",
  datasets: "A dataset this project uses is no longer stored. Upload the CSV again and retry.",
  compile: "This version could not be rebuilt with the current kit. Make a small change and retry.",
} as const;

const PRIVATE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function json(headers: Record<string, string>, body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...PRIVATE, ...headers } });
}

function notFound(what: string, headers: Record<string, string> = {}): Response {
  return studioError(404, "not_found", `No ${what} with that id is visible to this session.`, {
    headers,
  });
}

function issues(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`);
}

function partsReady<T>(build: () => T): T | Response {
  try {
    return build();
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError)
      return studioNotImplemented("the project store");
    throw error;
  }
}

export async function handleExport(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
  parts: StudioShipParts = STUDIO_SHIP_PARTS,
): Promise<Response> {
  const off = guardStudio(env);
  if (off !== null) return off;
  const studio = await studioSession(request, deps, { write: false });
  if (studio instanceof Response) return studio;
  if (!z.uuid().safeParse(projectId).success) return notFound("project", studio.headers);
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "zip";
  const versionParam = url.searchParams.get("versionId");
  if (
    (format !== "zip" && format !== "stackblitz") ||
    (versionParam !== null && !z.uuid().safeParse(versionParam).success)
  )
    return studioError(
      400,
      "invalid_request",
      "Use ?format=zip or ?format=stackblitz and a version id.",
      {
        headers: studio.headers,
      },
    );
  const store = partsReady(() => parts.store(studio.app, studio.session));
  if (store instanceof Response) return store;
  const project = await store.getProject(projectId);
  const version =
    project === null
      ? null
      : versionParam === null
        ? await store.headVersion(projectId)
        : await store.getVersion(projectId, versionParam);
  if (project === null || version === null) return notFound("project version", studio.headers);
  const quotas = partsReady(() => parts.quotas(studio.app));
  if (quotas instanceof Response) return quotas;
  const scope = "export.workspace.hour" as const;
  const decision = await quotas.take({
    scope,
    subject: studio.session.workspaceId,
    limit: STUDIO_QUOTAS[scope].limit,
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
  });
  if (!decision.allowed)
    return studioError(429, "rate_limited", SHIP_API_COPY.exportQuota, {
      headers: {
        "Retry-After": String(retryAfterSeconds(decision, Date.now())),
        ...studio.headers,
      },
    });
  const datasets = await loadDatasetTables(version.spec, (sha256) =>
    store.getBlob(projectId, sha256),
  );
  if (datasets.missing.length > 0)
    return studioError(409, "invalid_request", SHIP_API_COPY.datasets, { headers: studio.headers });
  const compiler = parts.compiler();
  const compiled = compiler.compile(version.spec, "export", { datasets: datasets.tables });
  if (!compiled.ok)
    return studioError(409, "invalid_request", SHIP_API_COPY.compile, { headers: studio.headers });
  if (format === "stackblitz")
    return json(
      studio.headers,
      stackblitzForm(compiled.files, {
        title: project.name,
        description: `Version ${String(version.number)} of a static site built with Delegate Studio. No dependencies, no build step.`,
      }),
    );
  const report = parts.checker(compiler).check({
    spec: version.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    datasets: datasets.tables,
    round: 0,
  });
  const built = buildExport({
    projectName: project.name,
    spec: version.spec,
    version,
    files: compiled.files,
    manifest: compiled.manifest,
    report,
    gatewayOrigin: requestOrigin(request),
  });
  return new Response(new Blob([built.zip as Uint8Array<ArrayBuffer>]), {
    status: 200,
    headers: {
      ...PRIVATE,
      ...studio.headers,
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(built.fileName),
      "Content-Length": String(built.zip.byteLength),
      "X-Content-Type-Options": "nosniff",
      "X-Delegate-Output-Hash": built.manifest.outputHash,
    },
  });
}

async function browserSession(
  request: Request,
  deps: ApiDeps,
  write: boolean,
): Promise<StudioSession | Response> {
  return studioSession(request, deps, { write, tokens: false });
}

export async function handleStartShip(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env);
  if (off !== null) return off;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  if (!z.uuid().safeParse(projectId).success) return notFound("project", studio.headers);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = StartShipRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "The ship request is not valid.", {
      issues: issues(parsed.error),
      headers: studio.headers,
    });
  const feature = SHIP_FEATURES[parsed.data.target];
  const featureOff = guardStudio(env, feature);
  if (featureOff !== null) return featureOff;
  const input = StudioShipInputSchema.safeParse({ ...parsed.data, projectId });
  if (!input.success)
    return studioError(400, "invalid_request", "The ship request is not valid.", {
      issues: issues(input.error),
      headers: studio.headers,
    });
  const started = await startStudioRun(
    studio,
    { missionId: STUDIO_SHIP_MISSION_ID, input: input.data },
    deps,
  );
  if (!started.ok) return started.response;
  return json(studio.headers, { projectId, runId: started.runId }, 202);
}

interface ShipRun {
  ctx: RunContext;
  view: ShipRunView;
  terminal: boolean;
}

const ShipInputView = z.object({
  target: z.enum(["share", "pull_request"]),
  projectId: z.uuid(),
  versionId: z.uuid(),
});

async function loadShipRun(
  studio: StudioSession,
  runId: string,
  deps: ApiDeps,
  revive: boolean,
): Promise<ShipRun | null> {
  const found = await getRunRecord(studio.app, studio.session.userId, runId);
  if (found?.mission !== STUDIO_SHIP_MISSION_ID) return null;
  const record = revive
    ? ((await reviveOrSweep(studio.app, studio.session.userId, found, deps)) ?? found)
    : found;
  const input = ShipInputView.safeParse(record.input);
  if (!input.success) return null;
  const events = await readAllEvents(studio.app, studio.session.userId, runId);
  return {
    ctx: { runId, workspaceId: record.workspaceId, userId: studio.session.userId },
    view: foldShipRun({ runId, ...input.data, events }),
    terminal: record.lastEventType !== null && isTerminalEventType(record.lastEventType),
  };
}

export async function handleShipRun(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env);
  if (off !== null) return off;
  const studio = await browserSession(request, deps, false);
  if (studio instanceof Response) return studio;
  const run = await loadShipRun(studio, runId, deps, true);
  if (run === null) return notFound("ship run", studio.headers);
  return json(studio.headers, run.view);
}

export async function handleShipDecision(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const off = guardStudio(env);
  if (off !== null) return off;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = StudioShipDecisionRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(
      400,
      "invalid_request",
      'Send { decision: "approved" | "rejected", specHash } with the spec hash you were shown.',
      { issues: issues(parsed.error), headers: studio.headers },
    );
  const run = await loadShipRun(studio, runId, deps, false);
  if (run === null) return notFound("ship run", studio.headers);
  if (run.terminal)
    return studioError(409, "run_active", "This ship run has already finished.", {
      headers: studio.headers,
    });
  const pending = await pendingStudioShipApproval(studio.app, studio.session.userId, runId);
  if (pending === null || run.view.request?.approvalId !== pending.action.approvalId)
    return studioError(409, "run_active", "Nothing in this run is waiting for your approval.", {
      headers: studio.headers,
    });
  if (parsed.data.specHash !== pending.action.specHash)
    return studioError(
      409,
      "unchanged",
      "This decision names a different version from the one waiting for approval, so it was not recorded.",
      { headers: studio.headers },
    );
  try {
    await recordStudioShipDecision(studio.app, run.ctx, pending.rowId, {
      approvalId: pending.action.approvalId,
      decision: parsed.data.decision,
      specHash: pending.action.specHash,
      actor: { type: "guest", id: studio.session.userId },
      ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
    });
  } catch (error: unknown) {
    if (error instanceof StudioShipDecisionError)
      return error.code === "forbidden"
        ? studioError(
            403,
            "not_authorised",
            "Your role in this workspace cannot approve shipping.",
            {
              headers: studio.headers,
            },
          )
        : studioError(409, "run_active", "This approval was already decided.", {
            headers: studio.headers,
          });
    throw error;
  }
  const after = await loadShipRun(studio, runId, deps, true);
  return json(studio.headers, after?.view ?? run.view);
}

export async function handleReportPublication(
  request: Request,
  slug: string,
  deps: ApiDeps,
  env: Env = process.env,
  parts: StudioShipParts = STUDIO_SHIP_PARTS,
): Promise<Response> {
  const off = guardStudio(env, "sharing");
  if (off !== null) return off;
  if (!isSameOrigin(request))
    return studioError(403, "forbidden_origin", "Reports are sent from the shared page itself.");
  if (!PUBLICATION_SLUG_PATTERN.test(slug))
    return studioError(404, "not_found", "This page is not available.");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = ReportRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "Pick a reason for the report.", {
      issues: issues(parsed.error),
    });
  const app = await deps.app();
  const reader = partsReady(() => parts.reader(app));
  if (reader instanceof Response) return reader;
  const quotas = partsReady(() => parts.quotas(app));
  if (quotas instanceof Response) return quotas;
  const reporter = reporterHash(deps.secret(), slug, studioClientAddress(request));
  const scope = "report.reporter.day" as const;
  const decision = await quotas.take({
    scope,
    subject: reporter,
    limit: STUDIO_QUOTAS[scope].limit,
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
  });
  if (!decision.allowed)
    return studioError(429, "rate_limited", SHIP_API_COPY.reportQuota, {
      headers: { "Retry-After": String(retryAfterSeconds(decision, Date.now())) },
    });
  const outcome = await reader.reportPublication({
    slug,
    reporterHash: reporter,
    reason: parsed.data.reason,
    ...(parsed.data.note === undefined || parsed.data.note === ""
      ? {}
      : { note: parsed.data.note }),
  });
  return json({}, { recorded: outcome.recorded, message: SHIP_API_COPY.reported }, 202);
}

export async function handleRevokePublication(
  request: Request,
  slug: string,
  deps: ApiDeps,
  env: Env = process.env,
  parts: StudioShipParts = STUDIO_SHIP_PARTS,
): Promise<Response> {
  const off = guardStudio(env, "sharing");
  if (off !== null) return off;
  const studio = await browserSession(request, deps, true);
  if (studio instanceof Response) return studio;
  const projectId = new URL(request.url).searchParams.get("projectId");
  if (
    !PUBLICATION_SLUG_PATTERN.test(slug) ||
    projectId === null ||
    !z.uuid().safeParse(projectId).success
  )
    return notFound("share link", studio.headers);
  const store = partsReady(() => parts.store(studio.app, studio.session));
  if (store instanceof Response) return store;
  const publication = (await store.listPublications(projectId)).find(
    (entry) => entry.slug === slug,
  );
  if (publication === undefined) return notFound("share link", studio.headers);
  if (!(await store.revokePublication(publication.id)))
    return studioError(
      409,
      "run_active",
      "This link is no longer live, so there is nothing to revoke.",
      {
        headers: studio.headers,
      },
    );
  return json(studio.headers, { revoked: true, slug, copy: STUDIO_COPY.shareReports });
}
