import { BackendError, type StudioBackend, type StudioFilesView } from "@delegate/mcp-server";
import { ArchetypeSchema, quotaAddress, studioPath } from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../api";
import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { createStudioProject, type StudioFailure } from "./create-project";
import { isStudioReady } from "./deps";
import { compileVersion, startStudioChange, studioParts } from "./projects-api";

type Env = Record<string, string | undefined>;

export interface StudioMcpContext {
  app: AppDatabase;
  session: GuestSession;
  deps: ApiDeps;
  origin: string;
  ip: string;
  env?: Env;
}

function refused(failure: StudioFailure): never {
  const wait =
    failure.retryAfterSeconds === undefined
      ? ""
      : ` Try again in about ${String(Math.ceil(failure.retryAfterSeconds / 60))} minute(s).`;
  throw new BackendError(`${failure.message}${wait}`);
}

const NOT_VISIBLE = "No Studio project with that id is visible to this token.";

export function studioMcpBackend(context: StudioMcpContext): StudioBackend | undefined {
  const env = context.env ?? process.env;
  if (!isStudioEnabled(env) || !isStudioReady()) return undefined;
  if (!("tokenId" in context.session)) return undefined;
  const { app, session, deps, origin } = context;
  const address = quotaAddress(context.ip);
  const started = (projectId: string, runId: string) => ({
    projectId,
    runId,
    studioUrl: `${origin}${studioPath(projectId)}`,
    runUrl: `${origin}/runs/${runId}`,
  });
  const parts = async () => {
    const found = await studioParts(app, session, deps);
    if (found === undefined) throw new BackendError("Studio is not ready on this deployment.");
    return found;
  };
  return {
    async build(request) {
      const archetype =
        request.archetype === undefined ? undefined : ArchetypeSchema.safeParse(request.archetype);
      if (archetype !== undefined && !archetype.success)
        throw new BackendError("That archetype is not one Studio builds.");
      const created = await createStudioProject(
        app,
        session,
        {
          brief: request.brief,
          ...(archetype === undefined ? {} : { archetype: archetype.data }),
          ...(request.csv === undefined ? {} : { csv: request.csv }),
        },
        deps,
        {
          address,
          bodyBytes: new TextEncoder().encode(JSON.stringify(request)).byteLength,
        },
      );
      if (!created.ok) refused(created.failure);
      return started(created.value.projectId, created.value.runId);
    },
    async change(request) {
      const studio = await parts();
      const project = await studio.store.getProject(request.projectId);
      if (project?.status !== "active" || project.headVersionId === null)
        throw new BackendError(NOT_VISIBLE);
      const result = await startStudioChange(
        { app, session, parts: studio },
        project,
        { parentVersionId: project.headVersionId, request: request.request },
        deps,
        { address, bodyBytes: new TextEncoder().encode(request.request).byteLength },
      );
      if (!result.ok) refused(result.failure);
      return started(result.projectId, result.runId);
    },
    async getProject(projectId) {
      const studio = await parts();
      const project = await studio.store.getProject(projectId);
      if (project?.status !== "active") return null;
      const versions = await studio.store.listVersions(projectId);
      const head =
        project.headVersionId === null ? null : await studio.store.headVersion(projectId);
      const summary = versions.find((version) => version.id === project.headVersionId);
      const requirements = head?.spec.requirements ?? [];
      return {
        project,
        head:
          summary === undefined
            ? null
            : {
                ...summary,
                requirementsMet: requirements.filter((entry) => entry.status === "met").length,
                requirementsTotal: requirements.length,
              },
        versions: versions.map(({ id, number, label, status, mode, createdAt }) => ({
          id,
          number,
          label,
          status,
          mode,
          createdAt,
        })),
        activeRunId: project.activeRunId,
        studioUrl: `${origin}${studioPath(projectId)}`,
      };
    },
    async getFiles(projectId, versionId) {
      const studio = await parts();
      const project = await studio.store.getProject(projectId);
      if (project === null) return null;
      const version =
        versionId === undefined
          ? await studio.store.headVersion(projectId)
          : await studio.store.getVersion(projectId, versionId);
      if (version === null) return null;
      const { compiled } = await compileVersion(studio, version, "export");
      if (!compiled.ok)
        throw new BackendError("The current kit cannot render this version; branch or restore it.");
      const view: StudioFilesView = {
        projectId,
        versionId: version.id,
        outputHash: compiled.manifest.outputHash,
        status: version.status,
        mode: version.mode,
        checks: version.checks,
        files: compiled.files.map((file) => ({
          path: file.path,
          mediaType: file.mediaType,
          sha256: file.sha256,
          bytes: file.bytes,
          content:
            file.encoding === "utf8"
              ? file.content
              : Buffer.from(file.content, "base64").toString("utf8"),
        })),
      };
      return view;
    },
  };
}
