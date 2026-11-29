import {
  ACTIVE_RUN_STATUSES,
  BranchProjectRequestSchema,
  BrowserProbeSchema,
  ChangeRequestSchema,
  DraftPreviewSchema,
  MoveHeadRequestSchema,
  ChangeStartedSchema,
  CreateChangeRequestSchema,
  CreateProjectRequestSchema,
  CSV_UPLOAD_LIMITS,
  CsvUploadSchema,
  DatasetUploadedSchema,
  loadDatasetTables,
  PREVIEW_TOKEN_TTL_SECONDS,
  previewBasePath,
  PreviewBundleSchema,
  ProjectListSchema,
  ProjectStartedSchema,
  ProjectViewSchema,
  quotaLimit,
  STUDIO_COPY,
  STUDIO_MISSION_ID,
  STUDIO_QUOTAS,
  STUDIO_RETENTION,
  tierLimits,
  VersionFilesSchema,
  VersionViewSchema,
  servedFiles,
  type ChangeRequest,
  type CompileResult,
  type DatasetTables,
  type PreviewBundle,
  type Project,
  type ProjectCard,
  type ProjectManifest,
  type ProjectView,
  type QuotaScope,
  type StudioAllowance,
  type StudioMissionDeps,
  type VersionWithSpec,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import { projectBrand } from "@delegate/studio-kit";
import { z } from "zod";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { reviveOrSweep } from "../durable";
import { appendEvent, getRunRecord, isTerminalEventType, type RunContext } from "../runs";
import type { GuestSession } from "../session";
import {
  branchStudioProject,
  createStudioProject,
  refusalFailure,
  storageCost,
  takeStudioQuotas,
  type StudioFailure,
} from "./create-project";
import { resolveAttachments } from "./attachments/api";
import { filesUsedByRun } from "./attachments/files-used";
import { parseCsv } from "./csv";
import { guardStudio, studioClientAddress, studioError, studioSession } from "./http";
import { resolveGuidance } from "./guidance";
import { runDraftSpec } from "./draft";
import { requestsByRun } from "./requests";
import { createStudioRun, scheduleStudioRun, studioRunnerUnavailable } from "./start-run";
import { codeProjectList } from "./code-project-list";
import { codePreviewPath } from "./code-workspace";
import { studioIdentity, type StudioIdentity } from "./store";

type Env = Record<string, string | undefined>;

const NO_RUN = "00000000-0000-0000-0000-000000000000";
const CREATE_BODY_BYTES = CSV_UPLOAD_LIMITS.bytes * 2 + 16 * 1024;
const CHANGE_BODY_BYTES = 256 * 1024;
const SMALL_BODY_BYTES = 8 * 1024;
const PROBE_BODY_BYTES = 16 * 1024;

export const PROJECT_COPY = {
  notFound: "No such project in this workspace.",
  versionNotFound: "No such version in this project.",
  notReady:
    "Studio is switched on here, but its kit, checks or store are not ready, so nothing can be shown.",
  notHead: (parent: number | null, head: number | null) =>
    `This change starts from version ${parent === null ? "that is not in this project" : String(parent)}, but the project is now at version ${head === null ? "none" : String(head)}. Reload to see the latest version, then try again.`,
  restoreMissing: "The version to restore is not part of this project.",
  bodyTooLarge: "The request body is too large.",
  notJson: "Send the request body as JSON in UTF-8.",
  compileFailed:
    "The current kit cannot render this version. Restore a newer version or branch the project.",
  probeStale:
    "This browser report is for other bytes than the current rendering, so it was not attached.",
  headMoved:
    "The project changed since this page loaded, so nothing was moved. Reload to see the latest version.",
  headMissing: "That version is not part of this project.",
  draftMissing: "This build has no preview to show yet.",
  datasetTooLarge: `The CSV file is too large. ${STUDIO_COPY.datasetRules}`,
  datasetNotUtf8: "The file is not UTF-8 text. Save it as “CSV UTF-8” and upload it again.",
} as const;

const DATASET_BODY_COPY = {
  tooLarge: PROJECT_COPY.datasetTooLarge,
  notUtf8: PROJECT_COPY.datasetNotUtf8,
};

function respond(status: number, body: unknown, headers: Record<string, string>): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", ...headers },
  });
}

function failureResponse(failure: StudioFailure, headers: Record<string, string>): Response {
  return studioError(failure.status, failure.code, failure.message, {
    ...(failure.issues === undefined ? {} : { issues: failure.issues }),
    headers: {
      ...headers,
      ...(failure.retryAfterSeconds === undefined
        ? {}
        : { "Retry-After": String(failure.retryAfterSeconds) }),
    },
  });
}

type Body = { ok: true; value: unknown; bytes: number } | { ok: false; response: Response };

async function readBody(
  request: Request,
  maxBytes: number,
  headers: Record<string, string>,
  copy: { tooLarge?: string; notUtf8?: string } = {},
): Promise<Body> {
  const tooLarge = copy.tooLarge ?? PROJECT_COPY.bodyTooLarge;
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json"))
    return {
      ok: false,
      response: studioError(415, "invalid_request", PROJECT_COPY.notJson, { headers }),
    };
  const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declared) && declared > maxBytes)
    return { ok: false, response: studioError(413, "invalid_request", tooLarge, { headers }) };
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes)
    return { ok: false, response: studioError(413, "invalid_request", tooLarge, { headers }) };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      response: studioError(400, "invalid_request", copy.notUtf8 ?? PROJECT_COPY.notJson, {
        headers,
      }),
    };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown, bytes: bytes.byteLength };
  } catch {
    return {
      ok: false,
      response: studioError(400, "invalid_request", PROJECT_COPY.notJson, { headers }),
    };
  }
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`);
}

interface Opened {
  app: AppDatabase;
  session: GuestSession;
  headers: Record<string, string>;
  parts: StudioMissionDeps;
}

async function open(
  request: Request,
  deps: ApiDeps,
  env: Env,
  write: boolean,
): Promise<Opened | Response> {
  const guarded = guardStudio(env);
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write });
  if (studio instanceof Response) return studio;
  const parts = await studioParts(studio.app, studio.session, deps);
  if (parts === undefined)
    return studioError(503, "not_available", PROJECT_COPY.notReady, { headers: studio.headers });
  return { app: studio.app, session: studio.session, headers: studio.headers, parts };
}

export function studioParts(
  app: AppDatabase,
  session: GuestSession,
  deps: Pick<ApiDeps, "studio">,
): Promise<StudioMissionDeps | undefined> {
  const ctx: RunContext = {
    runId: NO_RUN,
    workspaceId: session.workspaceId,
    userId: session.userId,
  };
  return deps.studio === undefined ? Promise.resolve(undefined) : deps.studio(app, ctx);
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

export function previewBundleFor(
  secret: string,
  session: GuestSession,
  versionId: string,
  manifest: ProjectManifest,
  now: Date,
  runId?: string,
): PreviewBundle {
  const expiresAt = Math.floor(now.getTime() / 1_000) + PREVIEW_TOKEN_TTL_SECONDS;
  const token = createPreviewTokens(secret).sign({
    v: 1,
    projectId: manifest.projectId,
    versionId,
    workspaceId: session.workspaceId,
    userId: session.userId,
    expiresAt,
    ...(runId === undefined ? {} : { runId }),
  });
  return PreviewBundleSchema.parse({
    projectId: manifest.projectId,
    versionId,
    token,
    basePath: previewBasePath(token),
    entry: manifest.pages[0]?.file ?? "index.html",
    pages: manifest.pages,
    outputHash: manifest.outputHash,
    expiresAt: new Date(expiresAt * 1_000).toISOString(),
  });
}

export function previewEntryPath(
  secret: string,
  session: GuestSession,
  projectId: string,
  versionId: string,
  now: Date,
): string {
  const expiresAt = Math.floor(now.getTime() / 1_000) + PREVIEW_TOKEN_TTL_SECONDS;
  const token = createPreviewTokens(secret).sign({
    v: 1,
    projectId,
    versionId,
    workspaceId: session.workspaceId,
    userId: session.userId,
    expiresAt,
  });
  return `${previewBasePath(token)}index.html`;
}

export async function versionTables(
  parts: StudioMissionDeps,
  version: VersionWithSpec,
): Promise<DatasetTables> {
  const loaded = await loadDatasetTables(version.spec, (sha) =>
    parts.store.getBlob(version.projectId, sha),
  );
  return loaded.tables;
}

export async function compileVersion(
  parts: StudioMissionDeps,
  version: VersionWithSpec,
  target: "preview" | "export" = "preview",
): Promise<{ compiled: CompileResult; datasets: DatasetTables }> {
  const datasets = await versionTables(parts, version);
  return { compiled: parts.compiler.compile(version.spec, target, { datasets }), datasets };
}

export async function studioAllowance(
  app: AppDatabase,
  session: GuestSession,
  parts: StudioMissionDeps,
  identity?: StudioIdentity,
  listed?: readonly Project[],
): Promise<StudioAllowance> {
  const who = identity ?? (await studioIdentity(app, session));
  const projects = (listed ?? (await parts.store.listProjects(50))).filter(
    (project) => project.status === "active",
  );
  const stored = await parts.quotas.storageBytes();
  const ceiling =
    STUDIO_RETENTION.storageBudgetBytes *
    (who.tier === "guest" ? STUDIO_RETENTION.storageRefuseGuestsAt : 1);
  return {
    tier: who.tier,
    projects: { used: projects.length, limit: tierLimits(who.tier).projects },
    storageFull: who.tier !== "member" && stored >= ceiling,
    canPublish: who.githubLogin !== null,
    githubLogin: who.githubLogin,
  };
}

type ActiveRun = ProjectView["activeRun"];

async function activeRunOf(
  app: AppDatabase,
  session: GuestSession,
  project: Project,
  deps: ApiDeps,
  revive: boolean,
): Promise<ActiveRun> {
  if (project.activeRunId === null) return null;
  const record = await getRunRecord(app, session.userId, project.activeRunId);
  if (record?.workspaceId !== session.workspaceId) return null;
  const current = revive
    ? ((await reviveOrSweep(app, session.userId, record, deps)) ?? record)
    : record;
  if (current.lastEventType !== null && isTerminalEventType(current.lastEventType)) return null;
  const status = ACTIVE_RUN_STATUSES.find((entry) => entry === current.status);
  return status === undefined ? null : { runId: current.id, status };
}

export async function projectView(
  opened: Pick<Opened, "app" | "session" | "parts">,
  project: Project,
  deps: ApiDeps,
  options: { revive: boolean; identity?: StudioIdentity },
): Promise<ProjectView> {
  const { app, session, parts } = opened;
  const now = deps.now?.() ?? new Date();
  const identity = options.identity ?? (await studioIdentity(app, session));
  const activeRun = await activeRunOf(app, session, project, deps, options.revive);
  const fresh = (await parts.store.getProject(project.id)) ?? project;
  const versions = await parts.store.listVersions(fresh.id);
  const headVersion = fresh.headVersionId === null ? null : await parts.store.headVersion(fresh.id);
  let preview: PreviewBundle | null = null;
  if (headVersion !== null) {
    const { compiled } = await compileVersion(parts, headVersion);
    if (compiled.ok)
      preview = previewBundleFor(deps.secret(), session, headVersion.id, compiled.manifest, now);
  }
  return ProjectViewSchema.parse({
    project: fresh,
    head: versions.find((version) => version.id === fresh.headVersionId) ?? null,
    versions,
    versionLimit: tierLimits(identity.tier).versionsPerProject,
    activeRun,
    preview,
    publications: await parts.store.listPublications(fresh.id),
    allowance: await studioAllowance(app, session, parts, identity),
    filesUsed: await filesUsedByRun(app, session, versions),
    requests: await requestsByRun(app, session, [
      ...versions.map((version) => version.runId),
      ...(activeRun === null ? [] : [activeRun.runId]),
    ]),
  });
}

async function liveProject(parts: StudioMissionDeps, projectId: string): Promise<Project | null> {
  if (!isUuid(projectId)) return null;
  const project = await parts.store.getProject(projectId);
  return project?.status === "active" ? project : null;
}

export async function handleListProjects(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  const listed = (await opened.parts.store.listProjectCards(50)).filter(
    (entry) => entry.project.status === "active",
  );
  const projects = listed.map((entry) => entry.project);
  const now = deps.now?.() ?? new Date();
  const cards: Record<string, ProjectCard> = {};
  for (const { project, head } of listed)
    cards[project.id] =
      head === null
        ? { previewPath: null, brand: null }
        : {
            previewPath: previewEntryPath(
              deps.secret(),
              opened.session,
              project.id,
              head.versionId,
              now,
            ),
            brand: projectBrand(head.name, head.theme),
          };
  const identity = await studioIdentity(opened.app, opened.session);
  const code = await codeProjectList(
    opened.app,
    opened.session,
    identity.tier,
    (projectId, versionId) =>
      codePreviewPath(deps.secret(), opened.session, projectId, versionId, now).path,
    env,
  );
  return respond(
    200,
    ProjectListSchema.parse({
      projects,
      allowance: await studioAllowance(
        opened.app,
        opened.session,
        opened.parts,
        identity,
        projects,
      ),
      cards,
      ...(code === null ? {} : { code }),
    }),
    opened.headers,
  );
}

export async function handleCreateProject(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardStudio(env);
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write: true });
  if (studio instanceof Response) return studio;
  const body = await readBody(request, CREATE_BODY_BYTES, studio.headers, DATASET_BODY_COPY);
  if (!body.ok) return body.response;
  const parsed = CreateProjectRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "This build request is not valid.", {
      issues: issuesOf(parsed.error),
      headers: studio.headers,
    });
  const attached = await resolveAttachments(studio.app, studio.session, parsed.data.attachments);
  if (!attached.ok) return failureResponse(attached.failure, studio.headers);
  const guided = await resolveGuidance(studio.app, studio.session, {
    projectId: null,
    text: parsed.data.brief,
  });
  const created = await createStudioProject(
    studio.app,
    studio.session,
    {
      brief: guided.text.length >= 3 ? guided.text : parsed.data.brief,
      ...(guided.guidance === undefined ? {} : { guidance: guided.guidance }),
      ...(parsed.data.plan === undefined ? {} : { plan: parsed.data.plan }),
      ...(parsed.data.archetype === undefined ? {} : { archetype: parsed.data.archetype }),
      ...(parsed.data.fromRunId === undefined ? {} : { fromRunId: parsed.data.fromRunId }),
      ...(parsed.data.csv === undefined ? {} : { csv: parsed.data.csv }),
      ...(attached.files === undefined ? {} : { attachments: attached.files }),
    },
    deps,
    { address: studioClientAddress(request), bodyBytes: body.bytes },
  );
  if (!created.ok) return failureResponse(created.failure, studio.headers);
  const { value } = created;
  const project = await value.studio.store.getProject(value.projectId);
  if (project === null)
    return studioError(500, "internal", PROJECT_COPY.notFound, { headers: studio.headers });
  const view = await projectView(
    { app: studio.app, session: studio.session, parts: value.studio },
    project,
    deps,
    { revive: false, identity: value.identity },
  );
  return respond(
    201,
    ProjectStartedSchema.parse({
      projectId: value.projectId,
      runId: value.runId,
      scaffoldVersionId: value.scaffoldVersionId,
      view,
    }),
    studio.headers,
  );
}

export async function handleGetProject(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  const project = await liveProject(opened.parts, projectId);
  if (project === null)
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  return respond(200, await projectView(opened, project, deps, { revive: true }), opened.headers);
}

export type ChangeKind = Pick<
  ChangeRequest,
  "request" | "ops" | "restoreVersionId" | "target" | "attachments" | "plan"
>;

export type ChangeStart =
  { ok: true; projectId: string; runId: string } | { ok: false; failure: StudioFailure };

const CHANGE_QUOTA: Readonly<Record<"model" | "edit", QuotaScope>> = {
  model: "change.project.hour",
  edit: "edit.project.hour",
};

export async function startStudioChange(
  opened: Pick<Opened, "app" | "session" | "parts">,
  project: Project,
  change: ChangeKind & { parentVersionId: string },
  deps: ApiDeps,
  options: { address: string | null; bodyBytes: number },
): Promise<ChangeStart> {
  const { app, session, parts } = opened;
  const fail = (failure: StudioFailure): ChangeStart => ({ ok: false, failure });
  const now = deps.now?.() ?? new Date();
  if (project.activeRunId !== null) {
    const running = await getRunRecord(app, session.userId, project.activeRunId);
    if (
      running !== null &&
      !(running.lastEventType !== null && isTerminalEventType(running.lastEventType))
    )
      return fail(refusalFailure("run_active"));
  }
  const versions = await parts.store.listVersions(project.id);
  const head = versions.find((version) => version.id === project.headVersionId) ?? null;
  if (change.parentVersionId !== head?.id) {
    const parent = versions.find((version) => version.id === change.parentVersionId);
    return fail({
      status: 400,
      code: "invalid_request",
      message: PROJECT_COPY.notHead(parent?.number ?? null, head?.number ?? null),
    });
  }
  if (change.restoreVersionId !== undefined) {
    if (!versions.some((version) => version.id === change.restoreVersionId))
      return fail({ status: 400, code: "invalid_request", message: PROJECT_COPY.restoreMissing });
    if (change.restoreVersionId === head.id) return fail(refusalFailure("unchanged"));
  }
  const identity = await studioIdentity(app, session);
  if (versions.length >= tierLimits(identity.tier).versionsPerProject)
    return fail(refusalFailure("version_limit"));
  const guest = identity.tier === "guest";
  const scope = CHANGE_QUOTA[change.request === undefined ? "edit" : "model"];
  const quota = await takeStudioQuotas(
    parts,
    [
      {
        scope,
        subject: project.id,
        limit: quotaLimit(scope, guest),
        windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
      },
      ...(options.address === null
        ? []
        : [
            {
              scope: "storage.ip.day" as const,
              subject: options.address,
              limit: quotaLimit("storage.ip.day", guest),
              windowSeconds: STUDIO_QUOTAS["storage.ip.day"].windowSeconds,
              cost: storageCost(options.bodyBytes),
            },
          ]),
    ],
    { "storage.ip.day": STUDIO_COPY.storageFull },
    STUDIO_COPY.changeQuota,
    now,
  );
  if (quota !== null) return fail(quota);
  const guided =
    change.request === undefined
      ? null
      : await resolveGuidance(app, session, { projectId: project.id, text: change.request });
  const input = ChangeRequestSchema.parse({
    mode: "change",
    projectId: project.id,
    parentVersionId: change.parentVersionId,
    ...(guided === null ? {} : { request: guided.text }),
    ...(guided?.guidance === undefined ? {} : { guidance: guided.guidance }),
    ...(change.plan === undefined || guided === null ? {} : { plan: change.plan }),
    ...(change.ops === undefined ? {} : { ops: change.ops }),
    ...(change.restoreVersionId === undefined ? {} : { restoreVersionId: change.restoreVersionId }),
    ...(change.target === undefined ? {} : { target: change.target }),
    ...(change.attachments === undefined || change.attachments.length === 0
      ? {}
      : { attachments: change.attachments }),
  });
  const created = await createStudioRun(
    app,
    session,
    { missionId: STUDIO_MISSION_ID, input },
    deps,
  );
  if (!created.ok)
    return fail({
      status: 503,
      code: "not_available",
      message: "Studio needs the live runtime: the simulated dev runner has no Studio script.",
    });
  const claimed = await parts.store.claimRun(project.id, created.run.ctx.runId);
  if (!claimed.ok) {
    const failure = refusalFailure(claimed.refusal);
    await appendEvent(app, created.run.ctx, {
      type: "run.failed",
      payload: { error: { code: `studio_${failure.code}`, message: failure.message } },
    }).catch(() => undefined);
    return fail(failure);
  }
  await scheduleStudioRun(app, created.run, deps);
  return { ok: true, projectId: project.id, runId: created.run.ctx.runId };
}

export async function handleCreateChange(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request, CHANGE_BODY_BYTES, opened.headers);
  if (!body.ok) return body.response;
  const parsed = CreateChangeRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "This change is not valid.", {
      issues: issuesOf(parsed.error),
      headers: opened.headers,
    });
  const project = await liveProject(opened.parts, projectId);
  if (project === null)
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  const { attachments: refs, ...change } = parsed.data;
  const attached = await resolveAttachments(opened.app, opened.session, refs);
  if (!attached.ok) return failureResponse(attached.failure, opened.headers);
  const started = await startStudioChange(
    opened,
    project,
    { ...change, ...(attached.files === undefined ? {} : { attachments: attached.files }) },
    deps,
    { address: studioClientAddress(request), bodyBytes: body.bytes },
  );
  if (!started.ok) {
    if (started.failure.status === 503) return studioRunnerUnavailable(opened.headers);
    return failureResponse(started.failure, opened.headers);
  }
  return respond(
    202,
    ChangeStartedSchema.parse({ projectId: started.projectId, runId: started.runId }),
    opened.headers,
  );
}

export async function handleBranchProject(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request, SMALL_BODY_BYTES, opened.headers);
  if (!body.ok) return body.response;
  const parsed = BranchProjectRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "Name the version to branch from.", {
      issues: issuesOf(parsed.error),
      headers: opened.headers,
    });
  if (!isUuid(projectId))
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  const branched = await branchStudioProject(
    opened.app,
    opened.session,
    { projectId, versionId: parsed.data.versionId },
    deps,
    { address: studioClientAddress(request), bodyBytes: body.bytes },
  );
  if (!branched.ok) return failureResponse(branched.failure, opened.headers);
  return respond(201, branched.value, opened.headers);
}

export async function handleUploadDataset(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request, CREATE_BODY_BYTES, opened.headers, DATASET_BODY_COPY);
  if (!body.ok) return body.response;
  const parsed = CsvUploadSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", STUDIO_COPY.datasetRules, {
      issues: issuesOf(parsed.error),
      headers: opened.headers,
    });
  const project = await liveProject(opened.parts, projectId);
  if (project === null)
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  const csv = parseCsv(parsed.data.name, parsed.data.text);
  if (!csv.ok)
    return studioError(400, "invalid_request", csv.message, {
      issues: [STUDIO_COPY.datasetRules],
      headers: opened.headers,
    });
  const identity = await studioIdentity(opened.app, opened.session);
  const address = studioClientAddress(request);
  const quota = await takeStudioQuotas(
    opened.parts,
    [
      {
        scope: "storage.ip.day",
        subject: address,
        limit: quotaLimit("storage.ip.day", identity.tier === "guest"),
        windowSeconds: STUDIO_QUOTAS["storage.ip.day"].windowSeconds,
        cost: storageCost(csv.value.blob.bytes.byteLength),
      },
    ],
    {},
    STUDIO_COPY.storageFull,
    deps.now?.() ?? new Date(),
  );
  if (quota !== null) return failureResponse(quota, opened.headers);
  const stored = await opened.parts.store.putBlob(project.id, csv.value.blob);
  if (!stored.ok) return failureResponse(refusalFailure(stored.refusal), opened.headers);
  return respond(201, DatasetUploadedSchema.parse({ dataset: csv.value.dataset }), opened.headers);
}

async function versionOf(
  opened: Opened,
  projectId: string,
  versionId: string,
): Promise<VersionWithSpec | Response> {
  const project = isUuid(projectId) ? await opened.parts.store.getProject(projectId) : null;
  const version =
    project === null || !isUuid(versionId)
      ? null
      : await opened.parts.store.getVersion(projectId, versionId);
  return (
    version ??
    studioError(404, "not_found", PROJECT_COPY.versionNotFound, { headers: opened.headers })
  );
}

export async function handleGetVersion(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  const version = await versionOf(opened, projectId, versionId);
  if (version instanceof Response) return version;
  const { compiled, datasets } = await compileVersion(opened.parts, version);
  if (!compiled.ok)
    return studioError(409, "invalid_request", PROJECT_COPY.compileFailed, {
      issues: compiled.issues.slice(0, 8).map((issue) => issue.message),
      headers: opened.headers,
    });
  const report = opened.parts.checker.check({
    spec: version.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    datasets,
    round: 0,
  });
  const { spec, ...summary } = version;
  return respond(
    200,
    VersionViewSchema.parse({
      version: summary,
      spec,
      manifest: compiled.manifest,
      report,
      preview: previewBundleFor(
        deps.secret(),
        opened.session,
        version.id,
        compiled.manifest,
        deps.now?.() ?? new Date(),
      ),
    }),
    opened.headers,
  );
}

export async function handleBrowserProbe(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request, PROBE_BODY_BYTES, opened.headers);
  if (!body.ok) return body.response;
  const probe = BrowserProbeSchema.safeParse(body.value);
  if (!probe.success)
    return studioError(400, "invalid_request", "This browser report is not valid.", {
      issues: issuesOf(probe.error),
      headers: opened.headers,
    });
  const version = await versionOf(opened, projectId, versionId);
  if (version instanceof Response) return version;
  const { compiled, datasets } = await compileVersion(opened.parts, version);
  if (!compiled.ok)
    return studioError(409, "invalid_request", PROJECT_COPY.compileFailed, {
      headers: opened.headers,
    });
  if (probe.data.outputHash !== compiled.manifest.outputHash)
    return studioError(409, "invalid_request", PROJECT_COPY.probeStale, {
      headers: opened.headers,
    });
  const report = opened.parts.checker.check({
    spec: version.spec,
    files: compiled.files,
    manifest: compiled.manifest,
    datasets,
    round: 0,
  });
  return respond(
    200,
    {
      report: opened.parts.checker.withBrowserProbe(report, probe.data),
      label: STUDIO_COPY.browserChecks.badge,
      note: STUDIO_COPY.browserChecks.body,
      stored: false,
    },
    opened.headers,
  );
}

export async function handleMoveHead(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, true);
  if (opened instanceof Response) return opened;
  const body = await readBody(request, SMALL_BODY_BYTES, opened.headers);
  if (!body.ok) return body.response;
  const parsed = MoveHeadRequestSchema.safeParse(body.value);
  if (!parsed.success)
    return studioError(400, "invalid_request", "This undo or redo is not valid.", {
      issues: issuesOf(parsed.error),
      headers: opened.headers,
    });
  const project = await liveProject(opened.parts, projectId);
  if (project === null)
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  const identity = await studioIdentity(opened.app, opened.session);
  const now = deps.now?.() ?? new Date();
  const quota = await takeStudioQuotas(
    opened.parts,
    [
      {
        scope: "edit.project.hour",
        subject: project.id,
        limit: quotaLimit("edit.project.hour", identity.tier === "guest"),
        windowSeconds: STUDIO_QUOTAS["edit.project.hour"].windowSeconds,
      },
    ],
    {},
    STUDIO_COPY.changeQuota,
    now,
  );
  if (quota !== null) return failureResponse(quota, opened.headers);
  const moved = await opened.parts.store.moveHead(project.id, parsed.data);
  if (!moved.ok) {
    if (moved.refusal === "stale_parent")
      return studioError(409, "invalid_request", PROJECT_COPY.headMoved, {
        headers: opened.headers,
      });
    if (moved.refusal === "not_found")
      return studioError(404, "not_found", PROJECT_COPY.headMissing, { headers: opened.headers });
    return failureResponse(refusalFailure(moved.refusal), opened.headers);
  }
  return respond(
    200,
    await projectView(opened, moved.value, deps, { revive: false, identity }),
    opened.headers,
  );
}

export async function handleRunDraft(
  request: Request,
  projectId: string,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  const project = await liveProject(opened.parts, projectId);
  if (project === null)
    return studioError(404, "not_found", PROJECT_COPY.notFound, { headers: opened.headers });
  const draft = await runDraftSpec(
    opened.app,
    opened.session,
    opened.parts.store,
    project.id,
    runId,
  );
  if (draft === null)
    return studioError(404, "not_found", PROJECT_COPY.draftMissing, { headers: opened.headers });
  const loaded = await loadDatasetTables(draft.spec, (sha) =>
    opened.parts.store.getBlob(project.id, sha),
  );
  const compiled = opened.parts.compiler.compile(draft.spec, "preview", {
    datasets: loaded.tables,
  });
  if (!compiled.ok)
    return studioError(409, "invalid_request", PROJECT_COPY.draftMissing, {
      headers: opened.headers,
    });
  return respond(
    200,
    DraftPreviewSchema.parse({
      runId,
      units: draft.units,
      specHash: compiled.manifest.specHash,
      bundle: previewBundleFor(
        deps.secret(),
        opened.session,
        draft.baseVersionId,
        compiled.manifest,
        deps.now?.() ?? new Date(),
        runId,
      ),
    }),
    opened.headers,
  );
}

function utf8(file: { encoding: "utf8" | "base64"; content: string }): string {
  return file.encoding === "utf8"
    ? file.content
    : new TextDecoder("utf-8", { fatal: false }).decode(Buffer.from(file.content, "base64"));
}

export async function handleVersionFiles(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await open(request, deps, env, false);
  if (opened instanceof Response) return opened;
  const version = await versionOf(opened, projectId, versionId);
  if (version instanceof Response) return version;
  const { compiled } = await compileVersion(opened.parts, version);
  if (!compiled.ok)
    return studioError(409, "invalid_request", PROJECT_COPY.compileFailed, {
      headers: opened.headers,
    });
  return respond(
    200,
    VersionFilesSchema.parse({
      versionId: version.id,
      outputHash: compiled.manifest.outputHash,
      files: servedFiles(compiled.files).map((file) => ({
        path: file.path,
        mediaType: file.mediaType,
        sha256: file.sha256,
        bytes: file.bytes,
        content: utf8(file),
      })),
    }),
    opened.headers,
  );
}
