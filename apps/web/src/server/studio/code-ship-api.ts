import { STUDIO_CODE_SHIP_FAILURES } from "@delegate/runtime/server";
import { STUDIO_CODE_SHIP_MISSION_ID, StudioCodeShipInputSchema } from "@delegate/studio";
import { z } from "zod";

import type { ApiDeps } from "../api";
import { executeRun } from "../execute-run";
import { createDbLease } from "../leases";
import { createRunRecord, getRunRecord, type RunContext } from "../runs";
import { handleToolDecision } from "../tool-approval-api";
import { beginCodeRequest, codeMissionDeps } from "./code-api";
import { guardStudio, studioError, studioSession } from "./http";
import { studioRunnerUnavailable } from "./start-run";

type Env = Record<string, string | undefined>;

export const CODE_SHIP_COPY = {
  started:
    "Checking the files and their environment variable names. You approve the exact files before any pull request opens.",
  notFound: "That code project or version is not in this workspace.",
  notVerified: STUDIO_CODE_SHIP_FAILURES.notVerified.message,
  noRun: "No code go-live run with that id is visible to this session.",
} as const;

export const CodeShipRequestSchema = StudioCodeShipInputSchema.omit({ projectId: true });

const ID = z.uuid();

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text().catch(() => "");
  try {
    return text.trim() === "" ? {} : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

export async function handleStartCodeShip(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardStudio(env, "codeTier") ?? guardStudio(env, "fullStack");
  if (guarded !== null) return guarded;
  const started = await beginCodeRequest(request, deps, env, true);
  if (started instanceof Response) return started;
  const { studio, code } = started;
  const parsed = CodeShipRequestSchema.safeParse(await readBody(request));
  if (!parsed.success)
    return studioError(400, "invalid_request", "The request is not valid.", {
      headers: studio.headers,
      issues: parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    });
  const notFound = () =>
    studioError(404, "not_found", CODE_SHIP_COPY.notFound, { headers: studio.headers });
  if (!ID.safeParse(projectId).success) return notFound();
  const project = await code.store.getProject(projectId);
  if (project?.workspaceId !== studio.session.workspaceId) return notFound();
  const version = await code.store.getVersion(projectId, parsed.data.versionId);
  if (version === null) return notFound();
  if (version.version.status !== "verified")
    return studioError(409, "invalid_request", CODE_SHIP_COPY.notVerified, {
      headers: studio.headers,
    });
  const runner = deps.runner();
  if (runner.execution !== "live") return studioRunnerUnavailable(studio.headers);
  const input = { projectId, ...parsed.data };
  const { runId } = await createRunRecord(studio.app, studio.session, {
    missionId: STUDIO_CODE_SHIP_MISSION_ID,
    input,
    execution: runner.execution,
  });
  const ctx: RunContext = {
    runId,
    workspaceId: studio.session.workspaceId,
    userId: studio.session.userId,
  };
  const studioCode = await codeMissionDeps(deps, studio.app, ctx, env).catch(() => undefined);
  deps.schedule(() =>
    executeRun({
      app: studio.app,
      ctx,
      missionId: STUDIO_CODE_SHIP_MISSION_ID,
      input,
      runner: runner.run,
      registry: deps.registry,
      autoApprovePlan: true,
      lease: createDbLease(studio.app, ctx),
      ...(studioCode === undefined ? {} : { studioCode }),
      ...(deps.shipInstallations === undefined
        ? {}
        : { findInstallation: deps.shipInstallations(ctx.workspaceId, ctx.userId) }),
    }),
  );
  return Response.json(
    { runId, message: CODE_SHIP_COPY.started },
    { status: 202, headers: { "Cache-Control": "no-store", ...studio.headers } },
  );
}

export async function handleCodeShipDecision(
  request: Request,
  runId: string,
  deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  const guarded = guardStudio(env, "codeTier") ?? guardStudio(env, "fullStack");
  if (guarded !== null) return guarded;
  const studio = await studioSession(request, deps, { write: true, tokens: false });
  if (studio instanceof Response) return studio;
  const record = ID.safeParse(runId).success
    ? await getRunRecord(studio.app, studio.session.userId, runId)
    : null;
  if (
    record?.workspaceId !== studio.session.workspaceId ||
    record.mission !== STUDIO_CODE_SHIP_MISSION_ID
  )
    return studioError(404, "not_found", CODE_SHIP_COPY.noRun, { headers: studio.headers });
  return handleToolDecision(request, runId, deps);
}
