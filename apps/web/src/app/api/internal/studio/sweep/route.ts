import { apiDeps } from "@/server/deps";
import { handleSweep } from "@/server/studio/continuation-api";

export const maxDuration = 300;

export function GET(request: Request): Promise<Response> {
  return handleSweep(request, apiDeps());
}
