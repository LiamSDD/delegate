import { sweepScheduledAgentsOnTraffic } from "@/server/agents/schedule";
import { handleGetRun } from "@/server/api";
import { apiDeps } from "@/server/deps";
import { sweepFlowsOnTraffic } from "@/server/flows/schedule";

export const maxDuration = 300;

export async function GET(request: Request, context: RouteContext<"/api/runs/[id]">) {
  const { id } = await context.params;
  const deps = apiDeps();
  sweepScheduledAgentsOnTraffic(deps);
  sweepFlowsOnTraffic(deps);
  return handleGetRun(request, id, deps);
}
