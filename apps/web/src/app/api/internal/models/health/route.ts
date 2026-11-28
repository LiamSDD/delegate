import { apiDeps } from "@/server/deps";
import { handleModelHealth } from "@/server/health/probe-job";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export function GET(request: Request): Promise<Response> {
  return handleModelHealth(request, apiDeps());
}
