import { apiDeps } from "@/server/deps";
import { handleContinue } from "@/server/studio/continuation-api";

export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
  return handleContinue(request, apiDeps());
}
