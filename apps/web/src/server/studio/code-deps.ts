import { randomUUID } from "node:crypto";

import {
  createCodeSandboxRunner,
  createSandboxProvider,
  createVercelSandboxProvider,
} from "@delegate/runtime/server";
import { StudioNotImplementedError, type StudioCodeMissionDeps } from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import type { AppDatabase } from "../db";
import { loadSandboxCredential } from "../model-credentials";
import type { RunContext } from "../runs";
import { secretBoxFromEnv } from "../secrets";
import {
  codeProjectStore,
  codeSandboxRunner,
  codeTemplates,
  isCodeTierReady,
  sandboxMeter,
} from "./code-store";
import { chooseSandbox } from "./sandbox-choice";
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
    const choice = await chooseSandbox({
      enabled: isStudioEnabled(env, "ownSandbox"),
      workspaceId: ctx.workspaceId,
      subject: ctx.userId,
      tier: usage.tier,
      meter,
      loadCredential: () =>
        loadSandboxCredential({ app, box: secretBoxFromEnv(env) }, session, new Date()),
      own: (credential) => createVercelSandboxProvider(credential),
      delegate: () => createSandboxProvider(env),
    });
    return {
      templates: codeTemplates(),
      store: codeProjectStore(app, session),
      sandbox:
        choice.source === "own" ? createCodeSandboxRunner(choice.provider) : codeSandboxRunner(env),
      meter: choice.meter,
      sandboxSource: choice.source,
      sandboxNotices: choice.notices,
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
