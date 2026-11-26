import { randomBytes, randomUUID } from "node:crypto";

import { StudioNotImplementedError, type StudioPublicMissionDeps } from "@delegate/studio";
import { createPublishGate, createSpecChecker } from "@delegate/studio-checks";
import { createKitCompiler } from "@delegate/studio-kit";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import { isStudioReady } from "./deps";
import { studioPublicOrigin } from "./public-origin";
import { isPublicLinksReady, publicLinkStore, publicPageScanner } from "./public-store";
import { studioQuotas, studioStore } from "./store";

function deploymentOrigin(env: Record<string, string | undefined>): string {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host === undefined || host === "" ? "http://localhost:3000" : `https://${host}`;
}

export function studioPublicMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  env: Record<string, string | undefined> = process.env,
  appOrigin: string = deploymentOrigin(env),
): Promise<StudioPublicMissionDeps | undefined> {
  if (!isStudioEnabled(env, "publicLinks") || !isStudioReady() || !isPublicLinksReady())
    return Promise.resolve(undefined);
  const origin = studioPublicOrigin(appOrigin, env);
  if (!origin.enabled) return Promise.resolve(undefined);
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  try {
    const compiler = createKitCompiler();
    return Promise.resolve({
      origin,
      compiler,
      checker: createSpecChecker(compiler.catalogue(), compiler.appRuntime()),
      gate: createPublishGate(),
      scanner: publicPageScanner(),
      studio: studioStore(app, session),
      links: publicLinkStore(app),
      quotas: studioQuotas(app),
      guestSubject: ctx.userId,
      address: "unknown",
      newId: randomUUID,
      newSlug: () => randomBytes(16).toString("base64url"),
    });
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return Promise.resolve(undefined);
    throw error;
  }
}
