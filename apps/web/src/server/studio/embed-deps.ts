import { isDbCodeStoreReady } from "@delegate/db/studio-code";
import { createEmbedFileCollector } from "@delegate/runtime";
import { createEmbedScanner } from "@delegate/runtime/server";
import { StudioNotImplementedError, type StudioEmbedMissionDeps } from "@delegate/studio";
import { createKitCompiler } from "@delegate/studio-kit";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import { codeProjectStore } from "./code-store";
import { isStudioReady } from "./deps";
import { embedApprovalDesk, embedStore } from "./embed-store";
import { studioPublicOrigin } from "./public-origin";
import { deploymentOrigin } from "./public-deps";
import { studioStore } from "./store";

export interface EmbedDepsOptions {
  env?: Record<string, string | undefined>;
  appOrigin?: string;
}

export function studioEmbedMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  options: EmbedDepsOptions = {},
): Promise<StudioEmbedMissionDeps | undefined> {
  const env = options.env ?? process.env;
  if (!isStudioEnabled(env, "embeds") || !isStudioReady()) return Promise.resolve(undefined);
  const origin = studioPublicOrigin(options.appOrigin ?? deploymentOrigin(env), env);
  if (!origin.enabled) return Promise.resolve(undefined);
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  try {
    return Promise.resolve({
      origin,
      embeds: embedStore(app, session),
      scanner: createEmbedScanner(),
      files: createEmbedFileCollector({
        studio: studioStore(app, session),
        compiler: createKitCompiler(),
        ...(isDbCodeStoreReady() ? { code: codeProjectStore(app, session) } : {}),
      }),
      approvals: embedApprovalDesk(app, ctx),
    });
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return Promise.resolve(undefined);
    throw error;
  }
}
