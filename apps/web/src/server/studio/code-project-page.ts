import { isDbCodeStoreReady } from "@delegate/db/studio-code";
import type { CodeProject, CodeTemplateId, CodeVersion } from "@delegate/studio";
import { z } from "zod";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { GuestSession } from "../session";
import { codeProjectStore } from "./code-store";

type Env = Record<string, string | undefined>;

export type CodeEmbedKind = "static" | "deployment";

export type CodeHead = Pick<CodeVersion, "id" | "number" | "status" | "buildHash">;

export interface CodeProjectPage {
  project: CodeProject;
  head: CodeHead | null;
  embed: { kind: CodeEmbedKind; versionId: string | null };
}

export function codeEmbedKind(templateId: CodeTemplateId): CodeEmbedKind {
  return templateId === "vite-react" ? "static" : "deployment";
}

export function isBuiltCodeVersion(version: Pick<CodeVersion, "status" | "buildHash">): boolean {
  return (
    (version.status === "verified" || version.status === "partial") && version.buildHash !== null
  );
}

export async function findCodeProjectPage(
  app: AppDatabase,
  session: GuestSession,
  projectId: string,
  env: Env = process.env,
): Promise<CodeProjectPage | null> {
  if (!z.uuid().safeParse(projectId).success) return null;
  if (!isStudioEnabled(env, "codeTier") || !isDbCodeStoreReady()) return null;
  const store = codeProjectStore(app, session);
  const project = await store.getProject(projectId);
  if (project?.workspaceId !== session.workspaceId) return null;
  const found =
    project.headVersionId === null
      ? null
      : await store.getVersion(project.id, project.headVersionId);
  const head: CodeHead | null =
    found === null
      ? null
      : {
          id: found.version.id,
          number: found.version.number,
          status: found.version.status,
          buildHash: found.version.buildHash,
        };
  const kind = codeEmbedKind(project.templateId);
  const versionId =
    head === null ? null : kind === "deployment" || isBuiltCodeVersion(head) ? head.id : null;
  return { project, head, embed: { kind, versionId } };
}
