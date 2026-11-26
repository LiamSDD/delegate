import { apiDeps } from "@/server/deps";
import { handleCodeShipDecision } from "@/server/studio/code-ship-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/code/ship/[runId]/decision">,
) {
  const { runId } = await context.params;
  return handleCodeShipDecision(request, runId, apiDeps());
}
