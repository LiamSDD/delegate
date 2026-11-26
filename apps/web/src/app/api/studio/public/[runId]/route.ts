import { apiDeps } from "@/server/deps";
import { handlePublicRun } from "@/server/studio/public-api";

export const maxDuration = 300;

export async function GET(request: Request, context: RouteContext<"/api/studio/public/[runId]">) {
  const { runId } = await context.params;
  return handlePublicRun(request, runId, apiDeps());
}
