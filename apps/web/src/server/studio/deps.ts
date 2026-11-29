import { randomUUID } from "node:crypto";

import { StudioNotImplementedError, type StudioMissionDeps } from "@delegate/studio";
import { areChecksReady, createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler, createKitScaffolder, isKitReady } from "@delegate/studio-kit";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import { attachmentImages } from "./attachments/store";
import { connectedGithubLogin, isStudioStoreReady, studioQuotas, studioStore } from "./store";

export interface StudioReadiness {
  kit: boolean;
  checks: boolean;
  store: boolean;
}

export function studioReadiness(): StudioReadiness {
  return { kit: isKitReady(), checks: areChecksReady(), store: isStudioStoreReady() };
}

export function isStudioReady(readiness: StudioReadiness = studioReadiness()): boolean {
  return readiness.kit && readiness.checks && readiness.store;
}

export async function studioMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  env: Record<string, string | undefined> = process.env,
): Promise<StudioMissionDeps | undefined> {
  if (!isStudioEnabled(env) || !isStudioReady()) return undefined;
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  try {
    const compiler = createKitCompiler();
    const login = await connectedGithubLogin(app, session);
    return {
      compiler,
      scaffolder: createKitScaffolder(),
      checker: createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
      gate: createPublishGate(),
      store: studioStore(app, session),
      quotas: studioQuotas(app),
      newId: randomUUID,
      attachments: attachmentImages(app, session),
      ...(login === undefined ? {} : { connectedGithubLogin: login }),
    };
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return undefined;
    throw error;
  }
}
