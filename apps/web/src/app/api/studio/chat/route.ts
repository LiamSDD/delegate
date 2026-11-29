import { apiDeps } from "@/server/deps";
import { handleStudioChat, studioAskDeps } from "@/server/studio/ask-api";

export const maxDuration = 120;

export function POST(request: Request): Promise<Response> {
  return handleStudioChat(request, null, apiDeps(), studioAskDeps());
}
