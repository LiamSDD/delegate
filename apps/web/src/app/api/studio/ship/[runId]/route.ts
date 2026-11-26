import { apiDeps } from "@/server/deps";
import { handleShipRun } from "@/server/studio/ship-api";

export const maxDuration = 300;

export async function GET(request: Request, context: RouteContext<"/api/studio/ship/[runId]">) {
  const { runId } = await context.params;
  return handleShipRun(request, runId, apiDeps());
}
