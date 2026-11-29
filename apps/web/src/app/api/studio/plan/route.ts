import { apiDeps } from "@/server/deps";
import { handleStudioPlan, studioAskDeps } from "@/server/studio/ask-api";

export const maxDuration = 120;

export function POST(request: Request): Promise<Response> {
  return handleStudioPlan(request, null, apiDeps(), studioAskDeps());
}
