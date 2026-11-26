import { apiDeps } from "@/server/deps";
import { handleAiGateway, handleAiPreflight } from "@/server/studio/ai-api";

export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handleAiGateway(request, apiDeps());
}

export function OPTIONS(request: Request): Response {
  return handleAiPreflight(request);
}
