import { apiDeps } from "@/server/deps";
import { handleStudioEnhance, studioAskDeps } from "@/server/studio/ask-api";

export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handleStudioEnhance(request, apiDeps(), studioAskDeps());
}
