import { assistantStores } from "../assistants";
import { chatDeps } from "../chat-deps";
import { apiDeps, modelSettingsDeps } from "../deps";
import type { V1Deps } from "./handlers";
import { v1RequestLimiter } from "./rate-limit";

export function v1Deps(): V1Deps {
  const chat = chatDeps();
  return {
    api: apiDeps(),
    limiter: v1RequestLimiter(),
    interop: { env: process.env },
    chat: { limiter: chat.guestLimiter, answer: chat.answer, stores: assistantStores },
    models: modelSettingsDeps(),
  };
}
