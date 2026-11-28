import { randomUUID } from "node:crypto";

import {
  CODE_LIMITS,
  CODE_TIER_LABEL,
  CodeTemplateIdSchema,
  SANDBOX_CPU,
  type CodeTemplateId,
  STUDIO_CODE_COPY,
  type CodeStoreRefusal,
  type SandboxUsage,
  type StudioCodeInput,
  type StudioCodeMissionDeps,
} from "@delegate/studio";
import { z } from "zod";

import { codeTierGuestFlags, isCodeTierOpenTo, isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import { createRunRecord, type RunContext } from "../runs";
import { studioCodeMissionDeps } from "./code-deps";
import { isCodeTierReady } from "./code-store";
import { guardStudio, studioError, studioSession, type StudioSession } from "./http";
import { studioRunnerUnavailable } from "./start-run";

type Env = Record<string, string | undefined>;

const PROJECT_ID = z.uuid();

export const CreateCodeProjectRequestSchema = z.strictObject({
  brief: z.string().trim().min(3).max(CODE_LIMITS.briefChars),
  templateId: CodeTemplateIdSchema.default("vite-react"),
  name: z.string().trim().min(1).max(80).optional(),
});

export const CodeChangeRequestSchema = z.strictObject({
  request: z.string().trim().min(1).max(CODE_LIMITS.changeRequestChars),
  parentVersionId: z.uuid(),
});

const STORE_ERRORS: Record<
  CodeStoreRefusal,
  { status: number; code: Parameters<typeof studioError>[1]; message: string }
> = {
  project_limit: {
    status: 409,
    code: "limit_reached",
    message: "This workspace already has as many code projects as it can hold.",
  },
  version_limit: {
    status: 409,
    code: "limit_reached",
    message: "This code project has reached its version limit.",
  },
  storage_full: {
    status: 507,
    code: "storage_full",
    message: "Studio storage is full right now. The kit still builds.",
  },
  not_found: { status: 404, code: "not_found", message: "This code project does not exist." },
  stale_parent: {
    status: 409,
    code: "run_active",
    message: "The project changed since this page loaded. Reload and try again.",
  },
  run_active: {
    status: 409,
    code: "run_active",
    message: "A build is already running on this project.",
  },
  run_unknown: { status: 500, code: "internal", message: "The build run could not be recorded." },
  source_too_large: {
    status: 413,
    code: "limit_reached",
    message: "The project is larger than the code tier allows.",
  },
  too_many_files: {
    status: 413,
    code: "limit_reached",
    message: "The project has more files than the code tier allows.",
  },
  build_too_large: {
    status: 413,
    code: "limit_reached",
    message: "The build is larger than the preview allows.",
  },
  unchanged: { status: 409, code: "unchanged", message: "Nothing changed." },
};

function storeError(refusal: CodeStoreRefusal, headers: Record<string, string>): Response {
  const entry = STORE_ERRORS[refusal];
  return studioError(entry.status, entry.code, entry.message, { headers });
}

function fallbackResponse(
  status: number,
  code: "sandbox_unavailable" | "sandbox_quota",
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    {
      error: { code, message },
      fallback: { tier: "kit", message: STUDIO_CODE_COPY.fallbackToKit },
    },
    {
      status,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", ...headers },
    },
  );
}

export function quotaMessage(usage: SandboxUsage): string | null {
  if (usage.studioUsedMs + SANDBOX_CPU.jobReserveMs > usage.studioLimitMs)
    return STUDIO_CODE_COPY.quotaMonth;
  if (
    usage.tier === "guest" &&
    usage.studioUsedMs >= usage.studioLimitMs * SANDBOX_CPU.guestsStopAtStudioShare
  )
    return STUDIO_CODE_COPY.guestsPaused;
  if (usage.usedMs + SANDBOX_CPU.jobReserveMs > usage.limitMs)
    return usage.tier === "guest" ? STUDIO_CODE_COPY.quotaGuests : STUDIO_CODE_COPY.quotaMonth;
  return null;
}

async function body<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.infer<T> | Response> {
  const raw: unknown = await request.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return studioError(400, "invalid_request", "The request is not valid.", {
    issues: parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  });
}

export async function codeMissionDeps(
  deps: ApiDeps,
  app: AppDatabase,
  ctx: RunContext,
  env: Env,
): Promise<StudioCodeMissionDeps | undefined> {
  if (deps.studioCode !== undefined) return deps.studioCode(app, ctx);
  if (!isCodeTierReady()) return undefined;
  return studioCodeMissionDeps(app, ctx, env);
}

export async function beginCodeRequest(
  request: Request,
  deps: ApiDeps,
  env: Env,
  write: boolean,
): Promise<{ studio: StudioSession; code: StudioCodeMissionDeps } | Response> {
  const guarded = guardStudio(env, "codeTier");
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write });
  if (studio instanceof Response) return studio;
  const ctx: RunContext = {
    runId: randomUUID(),
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  const code = await codeMissionDeps(deps, studio.app, ctx, env).catch(() => undefined);
  if (code === undefined)
    return fallbackResponse(
      503,
      "sandbox_unavailable",
      STUDIO_CODE_COPY.sandboxUnavailable,
      studio.headers,
    );
  return { studio, code };
}

export interface CodeBuildContext {
  studio: Pick<StudioSession, "app" | "session" | "headers">;
  code: StudioCodeMissionDeps;
}

async function startCodeRun(
  deps: ApiDeps,
  started: CodeBuildContext,
  input: StudioCodeInput,
  beforeSchedule?: (runId: string) => Promise<Response | null>,
  options: { runId?: string; onSettled?: () => Promise<void> } = {},
): Promise<{ runId: string } | Response> {
  const { studio, code } = started;
  const runner = deps.runner();
  if (runner.execution !== "live") return studioRunnerUnavailable(studio.headers);
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: "studio-code",
    input: { ...input },
    execution: runner.execution,
    ...(options.runId === undefined ? {} : { runId: options.runId }),
  });
  const refused = beforeSchedule === undefined ? null : await beforeSchedule(runId);
  if (refused !== null) return refused;
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  deps.schedule(() =>
    executeRun({
      app: studio.app,
      ctx,
      missionId: "studio-code",
      input: { ...input },
      runner: runner.run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(studio.app, ctx),
      studioCode: code,
      ...(options.onSettled === undefined ? {} : { onSettled: options.onSettled }),
    }),
  );
  return { runId };
}

export type CodeBuildRefusal =
  "closed" | "template" | "server_preview" | "quota" | "runner" | "store";

export interface CodeBuildRequest {
  brief: string;
  templateId: CodeTemplateId;
  name?: string;
  projectId?: string;
  runId?: string;
  onSettled?: () => Promise<void>;
}

export type CodeBuildStart =
  | {
      ok: true;
      projectId: string;
      runId: string;
      scaffoldVersionId: string;
      templateId: CodeTemplateId;
    }
  | { ok: false; refusal: CodeBuildRefusal; response: Response; resetsAt?: string };

function projectName(brief: string): string {
  return brief.length <= 60 ? brief : `${brief.slice(0, 59)}…`;
}

export async function startCodeBuild(
  started: CodeBuildContext,
  deps: ApiDeps,
  env: Env,
  request: CodeBuildRequest,
): Promise<CodeBuildStart> {
  const { studio, code } = started;
  const refuse = (refusal: CodeBuildRefusal, response: Response, resetsAt?: string) => ({
    ok: false as const,
    refusal,
    response,
    ...(resetsAt === undefined ? {} : { resetsAt }),
  });
  if (!isCodeTierOpenTo(code.tier, codeTierGuestFlags(env)))
    return refuse(
      "closed",
      fallbackResponse(403, "sandbox_quota", STUDIO_CODE_COPY.guestsSignIn, studio.headers),
    );
  const template =
    request.templateId === "next-fullstack" && !isStudioEnabled(env, "fullStack")
      ? null
      : code.templates.get(request.templateId);
  if (template === null)
    return refuse(
      "template",
      studioError(400, "invalid_request", "That template is not available.", {
        headers: studio.headers,
      }),
    );
  if (template.output.kind === "server" && code.tier === "guest")
    return refuse(
      "server_preview",
      fallbackResponse(
        403,
        "sandbox_quota",
        STUDIO_CODE_COPY.serverPreviewNeedsGithub,
        studio.headers,
      ),
    );
  const usage = await code.meter.usage(studio.session.workspaceId, code.tier);
  const quota = code.sandboxSource === "own" ? null : quotaMessage(usage);
  if (quota !== null)
    return refuse(
      "quota",
      fallbackResponse(429, "sandbox_quota", quota, studio.headers),
      usage.resetsAt,
    );
  if (deps.runner().execution !== "live")
    return refuse("runner", studioRunnerUnavailable(studio.headers));

  const projectId = request.projectId ?? code.newId();
  const scaffoldVersionId = code.newId();
  const created = await code.store.createProject({
    id: projectId,
    name: request.name ?? projectName(request.brief),
    templateId: template.id,
  });
  if (!created.ok) return refuse("store", storeError(created.refusal, studio.headers));
  const input: StudioCodeInput = {
    mode: "create",
    projectId,
    scaffoldVersionId,
    brief: request.brief,
    templateId: template.id,
  };
  const run = await startCodeRun(
    deps,
    started,
    input,
    async (runId) => {
      const scaffold = await code.store.commitVersion({
        id: scaffoldVersionId,
        projectId,
        parentVersionId: null,
        runId,
        templateId: template.id,
        templateVersion: template.version,
        files: code.templates
          .files(template.id)
          .map((file) => ({ ...file, source: "template" as const })),
        status: "scaffold",
        buildHash: null,
      });
      return scaffold.ok ? null : storeError(scaffold.refusal, studio.headers);
    },
    {
      ...(request.runId === undefined ? {} : { runId: request.runId }),
      ...(request.onSettled === undefined ? {} : { onSettled: request.onSettled }),
    },
  );
  if (run instanceof Response) return refuse("store", run);
  return { ok: true, projectId, runId: run.runId, scaffoldVersionId, templateId: template.id };
}

export async function handleCreateCodeProject(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const started = await beginCodeRequest(request, deps, env, true);
  if (started instanceof Response) return started;
  const { studio } = started;
  const parsed = await body(request, CreateCodeProjectRequestSchema);
  if (parsed instanceof Response) return parsed;
  const built = await startCodeBuild(started, deps, env, {
    brief: parsed.brief,
    templateId: parsed.templateId,
    ...(parsed.name === undefined ? {} : { name: parsed.name }),
  });
  if (!built.ok) return built.response;
  return Response.json(
    {
      projectId: built.projectId,
      runId: built.runId,
      scaffoldVersionId: built.scaffoldVersionId,
      templateId: built.templateId,
      label: CODE_TIER_LABEL,
      copy: {
        label: STUDIO_CODE_COPY.label,
        tierNote: STUDIO_CODE_COPY.tierNote,
        notPublic: STUDIO_CODE_COPY.notPublic,
      },
    },
    { status: 202, headers: { "Cache-Control": "no-store", ...studio.headers } },
  );
}

export async function handleGetCodeProject(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  if (!PROJECT_ID.safeParse(projectId).success)
    return (
      guardStudio(env, "codeTier") ??
      studioError(404, "not_found", "This code project does not exist.")
    );
  const started = await beginCodeRequest(request, deps, env, false);
  if (started instanceof Response) return started;
  const { studio, code } = started;
  const project = await code.store.getProject(projectId);
  if (project === null) return storeError("not_found", studio.headers);
  const head =
    project.headVersionId === null
      ? null
      : await code.store.getVersion(projectId, project.headVersionId);
  const usage = await code.meter.usage(studio.session.workspaceId, code.tier);
  return Response.json(
    {
      project,
      head:
        head === null
          ? null
          : {
              version: head.version,
              files: head.files.map((file) => ({
                ...file,
                source:
                  head.version.files.find((entry) => entry.path === file.path)?.source ??
                  "template",
              })),
            },
      usage,
      label: CODE_TIER_LABEL,
      copy: {
        label: STUDIO_CODE_COPY.label,
        tierNote: STUDIO_CODE_COPY.tierNote,
        notPublic: STUDIO_CODE_COPY.notPublic,
      },
    },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
        ...studio.headers,
      },
    },
  );
}

export async function handleCodeChange(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const started = await beginCodeRequest(request, deps, env, true);
  if (started instanceof Response) return started;
  const { studio, code } = started;
  if (!PROJECT_ID.safeParse(projectId).success) return storeError("not_found", studio.headers);
  const parsed = await body(request, CodeChangeRequestSchema);
  if (parsed instanceof Response) return parsed;
  const project = await code.store.getProject(projectId);
  if (project === null) return storeError("not_found", studio.headers);
  if (project.activeRunId !== null) return storeError("run_active", studio.headers);
  if (project.headVersionId !== parsed.parentVersionId)
    return storeError("stale_parent", studio.headers);
  if (!isCodeTierOpenTo(code.tier, codeTierGuestFlags(env)))
    return fallbackResponse(403, "sandbox_quota", STUDIO_CODE_COPY.guestsSignIn, studio.headers);
  const quota = quotaMessage(await code.meter.usage(studio.session.workspaceId, code.tier));
  if (quota !== null) return fallbackResponse(429, "sandbox_quota", quota, studio.headers);
  const run = await startCodeRun(deps, started, {
    mode: "change",
    projectId,
    parentVersionId: parsed.parentVersionId,
    request: parsed.request,
  });
  if (run instanceof Response) return run;
  return Response.json(
    { projectId, runId: run.runId, label: CODE_TIER_LABEL },
    { status: 202, headers: { "Cache-Control": "no-store", ...studio.headers } },
  );
}

export async function handleSandboxUsage(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const started = await beginCodeRequest(request, deps, env, false);
  if (started instanceof Response) return started;
  const { studio, code } = started;
  const usage = await code.meter.usage(studio.session.workspaceId, code.tier);
  return Response.json(
    { usage, message: quotaMessage(usage) },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
        ...studio.headers,
      },
    },
  );
}
