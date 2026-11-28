import { apiDeps } from "@/server/deps";
import { handlePublicDecision } from "@/server/studio/public-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/public/[runId]/decision">,
) {
  const { runId } = await context.params;
  return handlePublicDecision(request, runId, apiDeps());
}
