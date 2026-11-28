import type { ResolveDns } from "@delegate/runtime/security";
import type {
  ApiErrorCode,
  EmbedResource,
  StudioFiles,
  StudioProject,
  StudioStarted,
  StudioTier,
  StudioVersion,
} from "@delegate/sdk/contract";
import {
  EmbedSchema,
  STUDIO_API_ERROR_CODES,
  studioPath,
  type CodeProject,
  type CodeVersion,
  type Project,
  type StudioApiErrorCode,
  type StudioCodeMissionDeps,
  type StudioMissionDeps,
  type Version,
} from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import { codeTierParts, handleCodeChange, handleCreateCodeProject } from "../studio/code-api";
import { createStudioProject, type StudioFailure } from "../studio/create-project";
import {
  handleActivateEmbed,
  handleCreateEmbed,
  handleGetEmbed,
  handleListEmbeds,
  handleRevokeEmbed,
  handleUpdateEmbedOrigins,
} from "../studio/embeds";
import { studioClientAddress } from "../studio/http";
import { compileVersion, startStudioChange, studioParts } from "../studio/projects-api";
import type { AuthenticatedOperationId, V1Context, V1Result } from "./handlers";
import { V1Error } from "./errors";

type Env = Record<string, string | undefined>;

export interface V1StudioDeps {
  env?: Env;
  resolveDns?: ResolveDns;
}

type StudioHandler<Id extends AuthenticatedOperationId> = (
  ctx: V1Context<Id>,
) => Promise<V1Result<Id>>;

type AnyContext = V1Context<AuthenticatedOperationId>;

const CODE_VERSION_WALK_LIMIT = 200;
const FORWARDED_HEADERS = [
  "authorization",
  "x-forwarded-for",
  "x-real-ip",
  "x-forwarded-host",
  "x-forwarded-proto",
  "user-agent",
] as const;

const NOT_VISIBLE = "No Studio project with that id is visible to this token.";

const RENAMED: Partial<Record<StudioApiErrorCode, ApiErrorCode>> = {
  embed_limit: "limit_reached",
  run_active: "conflict",
  unchanged: "conflict",
  scan_blocked: "conflict",
  forbidden_origin: "forbidden",
  not_authorised: "forbidden",
  public_origin_unset: "unavailable",
  not_implemented: "unavailable",
  sandbox_unavailable: "unavailable",
};

const SHARED: readonly ApiErrorCode[] = [
  "invalid_request",
  "not_found",
  "rate_limited",
  "internal",
  "limit_reached",
  "storage_full",
  "embed_revoked",
  "static_only",
  "deployment_url_invalid",
  "deployment_url_private",
  "deployment_url_not_https",
];

function codeForStatus(status: number): ApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 413) return "payload_too_large";
  if (status === 429) return "rate_limited";
  if (status === 507) return "storage_full";
  return status >= 500 ? "unavailable" : "invalid_request";
}

export function studioErrorCode(status: number, code: string): ApiErrorCode {
  const known = (STUDIO_API_ERROR_CODES as readonly string[]).includes(code)
    ? (code as StudioApiErrorCode)
    : null;
  if (known === null) return codeForStatus(status);
  if (known === "not_available") return status === 404 ? "not_found" : "unavailable";
  if (known === "sandbox_quota") return status === 429 ? "rate_limited" : "forbidden";
  if (known === "invalid_request" && status === 409) return "conflict";
  if (known === "invalid_request" && status === 413) return "payload_too_large";
  const renamed = RENAMED[known];
  if (renamed !== undefined) return renamed;
  return (SHARED as readonly string[]).includes(known)
    ? (known as ApiErrorCode)
    : codeForStatus(status);
}

function retryHeaders(seconds: string | null | undefined): { headers?: Record<string, string> } {
  return seconds === null || seconds === undefined ? {} : { headers: { "Retry-After": seconds } };
}

function failureError(failure: StudioFailure): V1Error {
  return new V1Error(studioErrorCode(failure.status, failure.code), failure.message, {
    ...(failure.issues === undefined ? {} : { issues: failure.issues }),
    ...retryHeaders(
      failure.retryAfterSeconds === undefined ? undefined : String(failure.retryAfterSeconds),
    ),
  });
}

const StudioErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(z.string()).optional(),
  }),
});

async function responseError(response: Response): Promise<V1Error> {
  const parsed = StudioErrorBodySchema.safeParse(await response.json().catch(() => null));
  const code = studioErrorCode(response.status, parsed.success ? parsed.data.error.code : "");
  return new V1Error(
    code,
    parsed.success ? parsed.data.error.message : "The Studio request could not be completed.",
    {
      ...(parsed.success && parsed.data.error.issues !== undefined
        ? { issues: parsed.data.error.issues }
        : {}),
      ...retryHeaders(response.headers.get("retry-after")),
    },
  );
}

async function okBody<T extends z.ZodType>(response: Response, schema: T): Promise<z.output<T>> {
  if (!response.ok) throw await responseError(response);
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success)
    throw new Error(`a Studio handler answered outside its own contract: ${parsed.error.message}`);
  return parsed.data;
}

function envOf(ctx: AnyContext): Env {
  return ctx.deps.studio?.env ?? process.env;
}

function forwarded(ctx: AnyContext, path: string, method: string, body?: unknown): Request {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = ctx.request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(new URL(path, ctx.request.url), {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function bodyBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function links(ctx: AnyContext, tier: StudioTier, projectId: string, runId: string): StudioStarted {
  return {
    projectId,
    runId,
    tier,
    studioUrl: `${ctx.origin}${studioPath(projectId)}`,
    runUrl: `${ctx.origin}/runs/${runId}`,
  };
}

function notVisible(): V1Error {
  return new V1Error("not_found", NOT_VISIBLE);
}

type Located =
  | { tier: "kit"; parts: StudioMissionDeps; project: Project }
  | { tier: "code"; code: StudioCodeMissionDeps; project: CodeProject };

async function kitParts(ctx: AnyContext): Promise<StudioMissionDeps> {
  if (!isStudioEnabled(envOf(ctx))) throw notVisible();
  const parts = await studioParts(ctx.app, ctx.session, ctx.deps.api);
  if (parts === undefined)
    throw new V1Error("unavailable", "Studio's kit, checks or store are not ready here.");
  return parts;
}

async function locate(ctx: AnyContext, projectId: string): Promise<Located> {
  const parts = await kitParts(ctx);
  const project = await parts.store.getProject(projectId);
  if (project?.status === "active") return { tier: "kit", parts, project };
  const env = envOf(ctx);
  if (!isStudioEnabled(env, "codeTier")) throw notVisible();
  const code = await codeTierParts(ctx.app, ctx.session, ctx.deps.api, env);
  const found = code === undefined ? null : await code.store.getProject(projectId);
  if (code === undefined || found?.workspaceId !== ctx.session.workspaceId) throw notVisible();
  return { tier: "code", code, project: found };
}

function kitVersion(version: Version): StudioVersion {
  return {
    id: version.id,
    number: version.number,
    parentVersionId: version.parentVersionId,
    label: version.label,
    status: version.status,
    runId: version.runId,
    createdAt: version.createdAt,
  };
}

function codeVersion(version: CodeVersion): StudioVersion {
  return {
    id: version.id,
    number: version.number,
    parentVersionId: version.parentVersionId,
    label: null,
    status: version.status,
    runId: version.runId,
    createdAt: version.createdAt,
  };
}

async function codeVersions(
  code: StudioCodeMissionDeps,
  project: CodeProject,
): Promise<CodeVersion[]> {
  const found: CodeVersion[] = [];
  let next = project.headVersionId;
  while (next !== null && found.length < CODE_VERSION_WALK_LIMIT) {
    const entry = await code.store.getVersion(project.id, next);
    if (entry === null) break;
    found.push(entry.version);
    next = entry.version.parentVersionId;
  }
  return found;
}

async function projectResource(ctx: AnyContext, located: Located): Promise<StudioProject> {
  const studioUrl = `${ctx.origin}${studioPath(located.project.id)}`;
  if (located.tier === "kit") {
    const { project, parts } = located;
    const versions = await parts.store.listVersions(project.id);
    const head = versions.find((version) => version.id === project.headVersionId);
    return {
      id: project.id,
      tier: "kit",
      name: project.name,
      templateId: null,
      archetype: project.archetype,
      headVersionId: project.headVersionId,
      activeRunId: project.activeRunId,
      head: head === undefined ? null : kitVersion(head),
      createdAt: project.createdAt,
      expiresAt: project.expiresAt,
      studioUrl,
    };
  }
  const { project, code } = located;
  const head =
    project.headVersionId === null
      ? null
      : await code.store.getVersion(project.id, project.headVersionId);
  return {
    id: project.id,
    tier: "code",
    name: project.name,
    templateId: project.templateId,
    archetype: null,
    headVersionId: project.headVersionId,
    activeRunId: project.activeRunId,
    head: head === null ? null : codeVersion(head.version),
    createdAt: project.createdAt,
    expiresAt: project.expiresAt,
    studioUrl,
  };
}

const CodeStartedSchema = z.object({ projectId: z.uuid(), runId: z.uuid() });

const startStudioBuild: StudioHandler<"createStudioProject"> = async (ctx) => {
  const { prompt, tier, templateId } = ctx.body;
  if (tier === "code") {
    const started = await okBody(
      await handleCreateCodeProject(
        forwarded(ctx, "/api/studio/code/projects", "POST", {
          brief: prompt,
          ...(templateId === undefined ? {} : { templateId }),
        }),
        ctx.deps.api,
        envOf(ctx),
      ),
      CodeStartedSchema,
    );
    return { body: links(ctx, "code", started.projectId, started.runId) };
  }
  if (!isStudioEnabled(envOf(ctx))) throw notVisible();
  const created = await createStudioProject(ctx.app, ctx.session, { brief: prompt }, ctx.deps.api, {
    address: studioClientAddress(ctx.request),
    bodyBytes: bodyBytes(ctx.body),
  });
  if (!created.ok) throw failureError(created.failure);
  return { body: links(ctx, "kit", created.value.projectId, created.value.runId) };
};

const getStudioProject: StudioHandler<"getStudioProject"> = async (ctx) => ({
  body: await projectResource(ctx, await locate(ctx, ctx.params.projectId)),
});

const changeStudioProject: StudioHandler<"changeStudioProject"> = async (ctx) => {
  const located = await locate(ctx, ctx.params.projectId);
  const parentVersionId = ctx.body.parentVersionId ?? located.project.headVersionId;
  if (parentVersionId === null)
    throw new V1Error("conflict", "This project has no version to change yet.");
  if (located.tier === "code") {
    const started = await okBody(
      await handleCodeChange(
        forwarded(ctx, `/api/studio/code/projects/${located.project.id}/changes`, "POST", {
          request: ctx.body.prompt,
          parentVersionId,
        }),
        located.project.id,
        ctx.deps.api,
        envOf(ctx),
      ),
      CodeStartedSchema,
    );
    return { body: links(ctx, "code", started.projectId, started.runId) };
  }
  const result = await startStudioChange(
    { app: ctx.app, session: ctx.session, parts: located.parts },
    located.project,
    { parentVersionId, request: ctx.body.prompt },
    ctx.deps.api,
    { address: studioClientAddress(ctx.request), bodyBytes: bodyBytes(ctx.body) },
  );
  if (!result.ok) throw failureError(result.failure);
  return { body: links(ctx, "kit", result.projectId, result.runId) };
};

const listStudioVersions: StudioHandler<"listStudioVersions"> = async (ctx) => {
  const located = await locate(ctx, ctx.params.projectId);
  const versions =
    located.tier === "kit"
      ? (await located.parts.store.listVersions(located.project.id)).map(kitVersion)
      : (await codeVersions(located.code, located.project)).map(codeVersion);
  return { body: { data: versions.sort((a, b) => b.number - a.number) } };
};

async function kitFiles(
  parts: StudioMissionDeps,
  project: Project,
  versionId: string | undefined,
): Promise<StudioFiles> {
  const version =
    versionId === undefined
      ? await parts.store.headVersion(project.id)
      : await parts.store.getVersion(project.id, versionId);
  if (version === null) throw new V1Error("not_found", "No such version in this project.");
  const { compiled } = await compileVersion(parts, version, "export");
  if (!compiled.ok)
    throw new V1Error(
      "conflict",
      "The current kit cannot render this version. Restore a newer version or branch the project.",
    );
  return {
    projectId: project.id,
    versionId: version.id,
    tier: "kit",
    outputHash: compiled.manifest.outputHash,
    files: compiled.files.map((file) => ({
      path: file.path,
      mediaType: file.mediaType,
      sha256: file.sha256,
      bytes: file.bytes,
      encoding: file.encoding,
      content: file.content,
    })),
  };
}

async function codeFiles(
  code: StudioCodeMissionDeps,
  project: CodeProject,
  versionId: string | undefined,
): Promise<StudioFiles> {
  const target = versionId ?? project.headVersionId;
  const entry = target === null ? null : await code.store.getVersion(project.id, target);
  if (entry === null) throw new V1Error("not_found", "No such version in this project.");
  return {
    projectId: project.id,
    versionId: entry.version.id,
    tier: "code",
    outputHash: null,
    files: entry.files.map((file) => ({
      path: file.path,
      mediaType: null,
      sha256: file.sha256,
      bytes: file.bytes,
      encoding: "utf8",
      content: file.content,
    })),
  };
}

const listStudioFiles: StudioHandler<"listStudioFiles"> = async (ctx) => {
  const located = await locate(ctx, ctx.params.projectId);
  return {
    body:
      located.tier === "kit"
        ? await kitFiles(located.parts, located.project, ctx.query.versionId)
        : await codeFiles(located.code, located.project, ctx.query.versionId),
  };
};

const ActivationSchema = z.object({
  runId: z.uuid(),
  versionId: z.uuid(),
  state: z.enum([
    "scanning",
    "awaiting_approval",
    "activating",
    "active",
    "blocked",
    "declined",
    "failed",
  ]),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  approval: z
    .object({
      origins: z.array(z.string()),
      outputHash: z.string(),
      files: z.number().int().nonnegative(),
      bytes: z.number().int().nonnegative(),
      paths: z.array(z.string()),
    })
    .nullable(),
});

const EmbedViewSchema = z.object({
  embed: EmbedSchema,
  snippet: z.string(),
  url: z.string().nullable(),
  activation: ActivationSchema.nullable(),
  runId: z.uuid().optional(),
});
type EmbedViewBody = z.infer<typeof EmbedViewSchema>;

const EmbedListBodySchema = z.object({ embeds: z.array(EmbedViewSchema) });

function embedResource(ctx: AnyContext, view: EmbedViewBody): EmbedResource {
  const { embed } = view;
  return {
    id: embed.id,
    projectId: embed.projectId,
    kind: embed.kind,
    versionId: embed.versionId,
    deploymentUrl: embed.deploymentUrl,
    origins: embed.origins,
    status: embed.status,
    outputHash: embed.outputHash,
    createdAt: embed.createdAt,
    updatedAt: embed.updatedAt,
    snippet: view.snippet,
    url: view.url,
    activation:
      view.activation === null
        ? null
        : {
            runId: view.activation.runId,
            versionId: view.activation.versionId,
            state: view.activation.state,
            error: view.activation.error,
            approval: view.activation.approval,
          },
    studioUrl: `${ctx.origin}${studioPath(embed.projectId)}`,
    ...(view.runId === undefined ? {} : { runId: view.runId }),
  };
}

function embedOptions(ctx: AnyContext) {
  const resolveDns = ctx.deps.studio?.resolveDns;
  return resolveDns === undefined ? {} : { resolveDns };
}

const NOTHING_TO_EMBED =
  "This project has no finished version to embed yet. Wait for its build to finish, or name a version.";

async function embeddableVersion(located: Located, versionId: string | undefined): Promise<string> {
  const target = versionId ?? located.project.headVersionId;
  if (target === null) throw new V1Error("conflict", NOTHING_TO_EMBED);
  if (located.tier === "kit") {
    const version = await located.parts.store.getVersion(located.project.id, target);
    if (version === null) throw new V1Error("not_found", "No such version in this project.");
    if (version.status === "scaffold") throw new V1Error("conflict", NOTHING_TO_EMBED);
    return version.id;
  }
  const entry = await located.code.store.getVersion(located.project.id, target);
  if (entry === null) throw new V1Error("not_found", "No such version in this project.");
  const built =
    (entry.version.status === "verified" || entry.version.status === "partial") &&
    entry.version.buildHash !== null;
  if (!built) throw new V1Error("conflict", NOTHING_TO_EMBED);
  return entry.version.id;
}

const createEmbed: StudioHandler<"createEmbed"> = async (ctx) => {
  const { kind, versionId, deploymentUrl, origins, confirm } = ctx.body;
  const located = await locate(ctx, ctx.params.projectId);
  let body: Record<string, unknown>;
  if (deploymentUrl !== undefined && kind !== "static") {
    body = {
      kind: "deployment",
      deploymentUrl,
      origins,
      ...(confirm === undefined ? {} : { confirm }),
    };
  } else {
    body = { kind: "static", versionId: await embeddableVersion(located, versionId), origins };
  }
  const view = await okBody(
    await handleCreateEmbed(
      forwarded(ctx, `/api/studio/projects/${located.project.id}/embeds`, "POST", body),
      located.project.id,
      ctx.deps.api,
      envOf(ctx),
      embedOptions(ctx),
    ),
    EmbedViewSchema,
  );
  return { body: embedResource(ctx, view) };
};

const listEmbeds: StudioHandler<"listEmbeds"> = async (ctx) => {
  const located = await locate(ctx, ctx.params.projectId);
  const listed = await okBody(
    await handleListEmbeds(
      forwarded(ctx, `/api/studio/projects/${located.project.id}/embeds`, "GET"),
      located.project.id,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedListBodySchema,
  );
  return { body: { data: listed.embeds.map((view) => embedResource(ctx, view)) } };
};

const getEmbed: StudioHandler<"getEmbed"> = async (ctx) => {
  const view = await okBody(
    await handleGetEmbed(
      forwarded(ctx, `/api/studio/embeds/${ctx.params.embedId}`, "GET"),
      ctx.params.embedId,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedViewSchema,
  );
  return { body: embedResource(ctx, view) };
};

const updateEmbedOrigins: StudioHandler<"updateEmbedOrigins"> = async (ctx) => {
  const view = await okBody(
    await handleUpdateEmbedOrigins(
      forwarded(ctx, `/api/studio/embeds/${ctx.params.embedId}`, "PATCH", {
        origins: ctx.body.origins,
      }),
      ctx.params.embedId,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedViewSchema,
  );
  return { body: embedResource(ctx, view) };
};

const revokeEmbed: StudioHandler<"revokeEmbed"> = async (ctx) => {
  const view = await okBody(
    await handleRevokeEmbed(
      forwarded(ctx, `/api/studio/embeds/${ctx.params.embedId}`, "DELETE"),
      ctx.params.embedId,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedViewSchema,
  );
  return { body: embedResource(ctx, view) };
};

const activateEmbed: StudioHandler<"activateEmbed"> = async (ctx) => {
  const { embedId } = ctx.params;
  const current = await okBody(
    await handleGetEmbed(
      forwarded(ctx, `/api/studio/embeds/${embedId}`, "GET"),
      embedId,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedViewSchema,
  );
  const located = await locate(ctx, current.embed.projectId);
  const versionId = await embeddableVersion(located, ctx.body.versionId);
  const view = await okBody(
    await handleActivateEmbed(
      forwarded(ctx, `/api/studio/embeds/${embedId}/activation`, "POST", { versionId }),
      embedId,
      ctx.deps.api,
      envOf(ctx),
    ),
    EmbedViewSchema,
  );
  return { body: embedResource(ctx, view) };
};

export const STUDIO_HANDLERS = {
  createStudioProject: startStudioBuild,
  getStudioProject,
  changeStudioProject,
  listStudioVersions,
  listStudioFiles,
  createEmbed,
  listEmbeds,
  getEmbed,
  updateEmbedOrigins,
  revokeEmbed,
  activateEmbed,
} satisfies {
  [
    Id in
      | "createStudioProject"
      | "getStudioProject"
      | "changeStudioProject"
      | "listStudioVersions"
      | "listStudioFiles"
      | "createEmbed"
      | "listEmbeds"
      | "getEmbed"
      | "updateEmbedOrigins"
      | "revokeEmbed"
      | "activateEmbed"
  ]: StudioHandler<Id>;
};
