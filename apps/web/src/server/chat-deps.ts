import { randomUUID } from "node:crypto";

import modelsConfig from "@config/models.json";
import { answerQuestion } from "@delegate/runtime/server";

import { isByokEnabled, isOwnerModeEnabled } from "@/flags";

import { readCookie } from "./api";
import { assistantStores, ensureLoaded, findAssistant, workspaceKnowledge } from "./assistants";
import type { ChatDeps } from "./chat";
import { getAppDatabase } from "./db";
import { settleRunSpend } from "./model-spend";
import { modelEndpointPolicy } from "./deps";
import { loadRunCredentials } from "./model-credentials";
import { loadRepoPrompts } from "./runtime-runner";
import { secretBoxFromEnv } from "./secrets";
import {
  createRateLimiter,
  type RateLimiter,
  readGuest,
  SESSION_COOKIE,
  sessionSecret,
} from "./session";
import { OWNER_QUESTIONS_PER_HOUR, PUBLIC_QUESTIONS_PER_HOUR } from "./chat";

const holder = globalThis as typeof globalThis & {
  __delegateChatLimiters?: { public: RateLimiter; guest: RateLimiter };
};

function limiters() {
  holder.__delegateChatLimiters ??= {
    public: createRateLimiter({ limit: PUBLIC_QUESTIONS_PER_HOUR, windowMs: 3_600_000 }),
    guest: createRateLimiter({ limit: OWNER_QUESTIONS_PER_HOUR, windowMs: 3_600_000 }),
  };
  return holder.__delegateChatLimiters;
}

let prompts: ReturnType<typeof loadRepoPrompts> | undefined;

export function chatDeps(): ChatDeps {
  const stores = assistantStores();
  const env = process.env;
  return {
    publicLimiter: limiters().public,
    guestLimiter: limiters().guest,
    exists: async (id) => (await stores.assistants.get(id)) !== null,
    guest: async (request, assistantId) => {
      const app = await getAppDatabase();
      const session = await readGuest(app, readCookie(request, SESSION_COOKIE), sessionSecret());
      if (session === null) return null;
      const view = await findAssistant(app, session.userId, assistantId);
      if (view === null) return null;
      await ensureLoaded(stores, view);
      return {
        key: session.userId,
        scope: { userId: session.userId, workspaceId: view.workspaceId },
      };
    },
    answer: async function* ({ assistantId, question, history, signal, scope }) {
      prompts ??= loadRepoPrompts();
      const byok =
        scope !== undefined && isByokEnabled(env)
          ? await getAppDatabase().then((app) =>
              loadRunCredentials(
                { app, box: secretBoxFromEnv(env), endpoint: modelEndpointPolicy(env) },
                scope,
                new Date(),
              ),
            )
          : null;
      if (byok !== null && "unavailable" in byok) {
        yield { type: "refusal", reason: "unavailable", message: byok.unavailable };
        return;
      }
      const spend = { microUsd: 0, tokens: 0 };
      yield* answerQuestion({
        ...(byok === null
          ? {}
          : {
              byok,
              onOwnKeyUsage: (used: { microUsd: number; tokens: number }) => {
                spend.microUsd += used.microUsd;
                spend.tokens += used.tokens;
              },
            }),
        assistantId,
        question,
        history,
        signal,
        env,
        audience: isOwnerModeEnabled(env) ? "owner" : "public-demo",
        assistants: stores.assistants,
        knowledge:
          scope === undefined ? stores.knowledge : workspaceKnowledge(getAppDatabase, scope),
        modelsConfig,
        prompts,
        latency: "interactive",
      });
      if (byok !== null && scope !== undefined && (spend.microUsd > 0 || spend.tokens > 0))
        await getAppDatabase().then((app) =>
          settleRunSpend(
            { app },
            {
              ...scope,
              runId: randomUUID(),
              microUsd: spend.microUsd,
              tokens: spend.tokens,
              at: new Date(),
            },
          ),
        );
    },
  };
}
