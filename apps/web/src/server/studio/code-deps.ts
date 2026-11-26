import { randomUUID } from "node:crypto";

import { StudioNotImplementedError, type StudioCodeMissionDeps } from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import type { RunContext } from "../runs";
import {
  codeProjectStore,
  codeSandboxRunner,
  codeTemplates,
  isCodeTierReady,
  sandboxMeter,
} from "./code-store";
import { connectedGithubLogin } from "./store";

export async function studioCodeMissionDeps(
  app: AppDatabase,
  ctx: RunContext,
  env: Record<string, string | undefined> = process.env,
): Promise<StudioCodeMissionDeps | undefined> {
  if (!isStudioEnabled(env, "codeTier") || !isCodeTierReady()) return undefined;
  const session = { userId: ctx.userId, workspaceId: ctx.workspaceId };
  try {
    const meter = sandboxMeter(app, session);
    const usage = await meter.usage(ctx.workspaceId, "guest");
    const login = await connectedGithubLogin(app, session).catch((error: unknown) => {
      if (error instanceof StudioNotImplementedError) return undefined;
      throw error;
    });
    return {
      templates: codeTemplates(),
      store: codeProjectStore(app, session),
      sandbox: codeSandboxRunner(env),
      meter,
      tier: usage.tier,
      workspaceId: ctx.workspaceId,
      subject: ctx.userId,
      newId: randomUUID,
      ...(login === undefined ? {} : { connectedGithubLogin: login }),
    };
  } catch (error: unknown) {
    if (error instanceof StudioNotImplementedError) return undefined;
    throw error;
  }
}
