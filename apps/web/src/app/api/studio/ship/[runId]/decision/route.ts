import { apiDeps } from "@/server/deps";
import { handleShipDecision } from "@/server/studio/ship-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/ship/[runId]/decision">,
) {
  const { runId } = await context.params;
  return handleShipDecision(request, runId, apiDeps());
}
