import { randomUUID } from "node:crypto";

import { StudioNotImplementedError, type StudioPublicMissionDeps } from "@delegate/studio";
import { publicationSlug } from "@delegate/studio/node";
import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import { isStudioReady } from "./deps";
import { studioPublicOrigin } from "./public-origin";
import {
  isPublicLinksReady,
  publicApprovalDesk,
  publicLinkStore,
  publicPageScanner,
} from "./public-store";
import { studioQuotas, studioStore } from "./store";

export function deploymentOrigin(env: Record<string, string | undefined>): string {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host === undefined || host === "" ? "http://localhost:3000" : `https://${host}`;
}

export interface PublicDepsOptions {
  env?: Record<string, string | undefined>;
  appOrigin?: string;
  address?: string;
}

export function studioPublicMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  options: PublicDepsOptions = {},
): Promise<StudioPublicMissionDeps | undefined> {
  const env = options.env ?? process.env;
  if (!isStudioEnabled(env, "publicLinks") || !isStudioReady() || !isPublicLinksReady())
    return Promise.resolve(undefined);
  const origin = studioPublicOrigin(options.appOrigin ?? deploymentOrigin(env), env);
  if (!origin.enabled) return Promise.resolve(undefined);
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  try {
    const compiler = createKitCompiler();
    return Promise.resolve({
      approvals: publicApprovalDesk(app, ctx),
      origin,
      compiler,
      checker: createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
      gate: createPublishGate(),
      scanner: publicPageScanner(),
      studio: studioStore(app, session),
      links: publicLinkStore(app, session),
      quotas: studioQuotas(app),
      guestSubject: ctx.userId,
      address: options.address ?? "unknown",
      newId: randomUUID,
      newSlug: publicationSlug,
    });
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return Promise.resolve(undefined);
    throw error;
  }
}
