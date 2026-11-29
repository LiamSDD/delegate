import { runEvents, runs, withTenant } from "@delegate/db";
import {
  FileMediaTypeSchema,
  PREVIEW_TOKEN_PATTERN,
  PREVIEW_TOKEN_TTL_SECONDS,
  STUDIO_QUOTAS,
  retryAfterSeconds,
  type CodeFile,
  type CodeFileSource,
  type CodeProject,
  type CodeProjectStore,
  type CodeTemplates,
  type CodeVersion,
  type ProjectFile,
} from "@delegate/studio";
import { createPreviewTokens } from "@delegate/studio/node";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";
import { codeThreadEntry, type CodeThreadEntry } from "@/lib/studio-code/thread";
import {
  CONTENT_MESSAGES,
  checkRequest,
  contentOrigin,
  contentResponse,
  findServedFile,
  type ContentOutcome,
} from "@/lib/studio-preview/content";
import { createStoredZip, type ZipEntry } from "@/lib/studio-ship/zip";
import { contentDisposition, exportFileName } from "@/lib/studio-ship/export";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { reviveOrSweep } from "../durable";
import { getRunRecord, isTerminalEventType } from "../runs";
import type { GuestSession } from "../session";
import { isBuiltCodeVersion } from "./code-project-page";
import { codeProjectStore, codeTemplates, isCodeTierReady } from "./code-store";
import { guardStudio, requestOrigin, studioError, studioSession } from "./http";
import { studioQuotas } from "./store";

type Env = Record<string, string | undefined>;

export const CODE_THREAD_RUNS = 30;

const THREAD_EVENT_TYPES = [
  "step.started",
  "step.completed",
  "step.failed",
  "studio.code.unit.settled",
  "studio.sandbox.reported",
  "studio.code.version.committed",
  "agent.message",
  "run.failed",
  "run.completed",
];

const ID = z.uuid();
const PRIVATE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export const CODE_WORKSPACE_COPY = {
  notFound: "This code project does not exist.",
  versionNotFound: "This version is not part of the project.",
  exportQuota: "Downloads are busy for this workspace. Try again in a few minutes.",
  templateChanged:
    "This version was built on an earlier release of its template. Download it from a newer version, or ask for a change to bring it up to date.",
  notReady: "Code projects are not available on this deployment right now.",
} as const;

export function codePreviewTokens(secret: string) {
  return createPreviewTokens(`${secret}:studio-code-preview`);
}

export function codePreviewBasePath(token: string): string {
  return `/api/studio/code/preview/${PREVIEW_TOKEN_PATTERN.test(token) ? token : "_"}/`;
}

export function codePreviewPath(
  secret: string,
  session: GuestSession,
  projectId: string,
  versionId: string,
  now: Date,
): { path: string; expiresAt: string } {
  const expiresAt = Math.floor(now.getTime() / 1_000) + PREVIEW_TOKEN_TTL_SECONDS;
  const token = codePreviewTokens(secret).sign({
    v: 1,
    projectId,
    versionId,
    workspaceId: session.workspaceId,
    userId: session.userId,
    expiresAt,
  });
  return {
    path: `${codePreviewBasePath(token)}index.html`,
    expiresAt: new Date(expiresAt * 1_000).toISOString(),
  };
}

export async function codeThread(
  app: AppDatabase,
  session: GuestSession,
  projectId: string,
  now: Date,
): Promise<CodeThreadEntry[]> {
  if (!ID.safeParse(projectId).success) return [];
  return withTenant(app.db, session.userId, async (tx) => {
    const found = await tx
      .select({ id: runs.id, input: runs.input, createdAt: runs.createdAt })
      .from(runs)
      .where(
        and(
          eq(runs.workspaceId, session.workspaceId),
          eq(runs.mission, "studio-code"),
          sql`${runs.input} ->> 'projectId' = ${projectId}`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(CODE_THREAD_RUNS);
    if (found.length === 0) return [];
    const events = await tx
      .select({
        runId: runEvents.runId,
        type: runEvents.type,
        stepId: runEvents.stepId,
        payload: runEvents.payload,
      })
      .from(runEvents)
      .where(
        and(
          inArray(
            runEvents.runId,
            found.map((run) => run.id),
          ),
          inArray(runEvents.type, THREAD_EVENT_TYPES),
        ),
      )
      .orderBy(asc(runEvents.runId), asc(runEvents.seq));
    const byRun = new Map<string, typeof events>();
    for (const event of events) byRun.set(event.runId, [...(byRun.get(event.runId) ?? []), event]);
    return [...found]
      .reverse()
      .map((run) =>
        codeThreadEntry(
          { runId: run.id, input: run.input, createdAt: run.createdAt.toISOString() },
          byRun.get(run.id) ?? [],
          now,
        ),
      );
  });
}

export async function settleActiveCodeRun(
  app: AppDatabase,
  session: GuestSession,
  project: CodeProject,
  store: Pick<CodeProjectStore, "releaseRun">,
  deps: ApiDeps,
): Promise<CodeProject> {
  const runId = project.activeRunId;
  if (runId === null) return project;
  const record = await getRunRecord(app, session.userId, runId);
  const current =
    record?.workspaceId === session.workspaceId
      ? ((await reviveOrSweep(app, session.userId, record, deps)) ?? record)
      : null;
  const live =
    current !== null &&
    current.status !== "completed" &&
    current.status !== "failed" &&
    (current.lastEventType === null || !isTerminalEventType(current.lastEventType));
  if (live) return project;
  await store.releaseRun(project.id, runId);
  return { ...project, activeRunId: null };
}

export function sourcedFiles(
  version: CodeVersion,
  files: readonly CodeFile[],
): (CodeFile & { source: CodeFileSource })[] {
  const sources = new Map(version.files.map((entry) => [entry.path, entry.source]));
  return files.map((file) => ({ ...file, source: sources.get(file.path) ?? "template" }));
}

interface CodeReader {
  store: CodeProjectStore;
  templates: CodeTemplates;
  session: GuestSession;
  app: AppDatabase;
  headers: Record<string, string>;
}

async function openReader(
  request: Request,
  deps: ApiDeps,
  env: Env,
): Promise<
  { reader: CodeReader; archive: (id: CodeProject["templateId"]) => readonly ZipEntry[] } | Response
> {
  const guarded = guardStudio(env, "codeTier");
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write: false });
  if (studio instanceof Response) return studio;
  if (!isCodeTierReady())
    return studioError(503, "not_available", CODE_WORKSPACE_COPY.notReady, {
      headers: studio.headers,
    });
  const catalogue = codeTemplates();
  return {
    reader: {
      store: codeProjectStore(studio.app, studio.session),
      templates: catalogue,
      session: studio.session,
      app: studio.app,
      headers: studio.headers,
    },
    archive: (id) => catalogue.archive(id).map((file) => ({ path: file.path, bytes: file.bytes })),
  };
}

function json(body: unknown, headers: Record<string, string>, status = 200): Response {
  return Response.json(body, { status, headers: { ...PRIVATE, ...headers } });
}

export async function handleGetCodeVersion(
  request: Request,
  projectId: string,
  versionId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await openReader(request, deps, env);
  if (opened instanceof Response) return opened;
  const { reader } = opened;
  if (!ID.safeParse(projectId).success || !ID.safeParse(versionId).success)
    return studioError(404, "not_found", CODE_WORKSPACE_COPY.versionNotFound, {
      headers: reader.headers,
    });
  const project = await reader.store.getProject(projectId);
  const found = project === null ? null : await reader.store.getVersion(projectId, versionId);
  if (found === null)
    return studioError(404, "not_found", CODE_WORKSPACE_COPY.versionNotFound, {
      headers: reader.headers,
    });
  return json(
    { version: found.version, files: sourcedFiles(found.version, found.files) },
    reader.headers,
  );
}

export function codeExportEntries(input: {
  archive: readonly ZipEntry[];
  files: readonly CodeFile[];
}): ZipEntry[] {
  const encoder = new TextEncoder();
  const written = new Map(input.files.map((file) => [file.path, encoder.encode(file.content)]));
  const entries: ZipEntry[] = input.archive
    .filter((file) => !written.has(file.path))
    .map((file) => ({ path: file.path, bytes: file.bytes }));
  for (const [path, bytes] of written) entries.push({ path, bytes });
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function handleCodeExport(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const opened = await openReader(request, deps, env);
  if (opened instanceof Response) return opened;
  const { reader, archive } = opened;
  const versionParam = new URL(request.url).searchParams.get("versionId");
  if (
    !ID.safeParse(projectId).success ||
    (versionParam !== null && !ID.safeParse(versionParam).success)
  )
    return studioError(404, "not_found", CODE_WORKSPACE_COPY.notFound, { headers: reader.headers });
  const project = await reader.store.getProject(projectId);
  const versionId = versionParam ?? project?.headVersionId ?? null;
  const found =
    project === null || versionId === null
      ? null
      : await reader.store.getVersion(projectId, versionId);
  if (project === null || found === null)
    return studioError(404, "not_found", CODE_WORKSPACE_COPY.versionNotFound, {
      headers: reader.headers,
    });
  const template = reader.templates.get(found.version.templateId);
  if (template?.version !== found.version.templateVersion)
    return studioError(409, "invalid_request", CODE_WORKSPACE_COPY.templateChanged, {
      headers: reader.headers,
    });
  const scope = "export.workspace.hour" as const;
  const decision = await studioQuotas(reader.app).take({
    scope,
    subject: reader.session.workspaceId,
    limit: STUDIO_QUOTAS[scope].limit,
    windowSeconds: STUDIO_QUOTAS[scope].windowSeconds,
  });
  if (!decision.allowed)
    return studioError(429, "rate_limited", CODE_WORKSPACE_COPY.exportQuota, {
      headers: {
        ...reader.headers,
        "Retry-After": String(retryAfterSeconds(decision, Date.now())),
      },
    });
  const zip = createStoredZip(
    codeExportEntries({ archive: archive(found.version.templateId), files: found.files }),
  );
  const name = exportFileName(`${project.name}-v${String(found.version.number)}`);
  return new Response(new Blob([zip as Uint8Array<ArrayBuffer>]), {
    status: 200,
    headers: {
      ...PRIVATE,
      ...reader.headers,
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(name),
      "Content-Length": String(zip.byteLength),
    },
  });
}

function refusal(
  status: 403 | 404 | 503,
  guard: "token" | "version" | "file" | "unavailable" | "flag",
): ContentOutcome {
  return {
    type: "refusal",
    status,
    guard,
    message: guard === "flag" ? CONTENT_MESSAGES.flag : CONTENT_MESSAGES[guard],
  };
}

export async function codePreviewOutcome(
  request: Request,
  token: string,
  segments: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app" | "secret">,
  env: Env = process.env,
  now: Date = new Date(),
): Promise<ContentOutcome> {
  if (!isStudioEnabled(env, "codeTier") || !isCodeTierReady()) return refusal(404, "flag");
  const checked = checkRequest({
    method: request.method,
    secFetchDest: request.headers.get("sec-fetch-dest"),
    segments,
  });
  if (!checked.ok) return checked.refusal;
  let claims: ReturnType<ReturnType<typeof codePreviewTokens>["verify"]>;
  try {
    claims = codePreviewTokens(deps.secret()).verify(token, now);
  } catch {
    return refusal(503, "unavailable");
  }
  if (claims === null) return refusal(403, "token");
  try {
    const store = codeProjectStore(await deps.app(), {
      userId: claims.userId,
      workspaceId: claims.workspaceId,
    });
    const found = await store.getVersion(claims.projectId, claims.versionId);
    if (found === null || !isBuiltCodeVersion(found.version)) return refusal(404, "version");
    const path =
      checked.kind === "document" && !checked.path.endsWith(".html") ? "index.html" : checked.path;
    const build =
      (await store.readBuildFile(claims.projectId, claims.versionId, path)) ??
      (await store.readBuildFile(claims.projectId, claims.versionId, `/${path}`));
    const mediaType = FileMediaTypeSchema.safeParse(build?.mediaType);
    if (build === null || !mediaType.success) return refusal(404, "file");
    const file: ProjectFile = {
      path,
      mediaType: mediaType.data,
      encoding: "base64",
      content: Buffer.from(build.bytes).toString("base64"),
      sha256: build.sha256,
      bytes: build.bytes.byteLength,
    };
    const served = findServedFile(
      [file],
      path,
      checked.kind,
      request.headers.get("sec-fetch-dest"),
    );
    if (served === null) return refusal(404, "file");
    return { type: "file", status: 200, guard: "served", kind: checked.kind, file: served };
  } catch {
    return refusal(503, "unavailable");
  }
}

function originOf(request: Request): string {
  const candidates: (string | null)[] = [];
  try {
    candidates.push(requestOrigin(request));
  } catch {
    candidates.push(null);
  }
  try {
    candidates.push(new URL(request.url).origin);
  } catch {
    candidates.push(null);
  }
  return contentOrigin(candidates);
}

export async function handleCodePreviewContent(
  request: Request,
  token: string,
  segments: readonly string[] | undefined,
  deps: Pick<ApiDeps, "app" | "secret">,
  env: Env = process.env,
): Promise<Response> {
  const outcome = await codePreviewOutcome(request, token, segments, deps, env);
  return contentResponse(outcome, {
    origin: originOf(request),
    basePath: codePreviewBasePath(token),
    hosted: false,
    method: request.method,
  });
}
