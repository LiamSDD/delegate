import { isDbCodeStoreReady } from "@delegate/db/studio-code";
import {
  CODE_LIMITS,
  CODE_PROJECT_LIST_MAX,
  StudioNotImplementedError,
  type CodeProjectList,
  type CodeProjectSummary,
  type StudioTier,
} from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { codeEmbedKind } from "./code-project-page";
import { codeProjectStore } from "./code-store";

type Env = Record<string, string | undefined>;

export function codeProjectLimit(tier: StudioTier): number {
  return tier === "guest" ? CODE_LIMITS.guestProjects : CODE_LIMITS.projects;
}

export function isPreviewableCodeHead(project: CodeProjectSummary): boolean {
  return (
    codeEmbedKind(project.templateId) === "static" &&
    project.headVersionId !== null &&
    project.head?.built === true &&
    (project.head.status === "verified" || project.head.status === "partial")
  );
}

export async function codeProjectList(
  app: AppDatabase,
  session: GuestSession,
  tier: StudioTier,
  preview: (projectId: string, versionId: string) => string,
  env: Env = process.env,
): Promise<CodeProjectList | null> {
  if (!isStudioEnabled(env, "codeTier") || !isDbCodeStoreReady()) return null;
  try {
    const found = await codeProjectStore(app, session).listProjects(CODE_PROJECT_LIST_MAX);
    const projects = found.map((project) => ({
      ...project,
      previewPath:
        isPreviewableCodeHead(project) && project.headVersionId !== null
          ? preview(project.id, project.headVersionId)
          : null,
    }));
    return { projects, used: projects.length, limit: codeProjectLimit(tier) };
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return null;
    throw error;
  }
}
