import { withScheduledAgents } from "@/server/agents/schedule";
import { apiDeps } from "@/server/deps";
import { withDueFlows } from "@/server/flows/schedule";
import { handleSweep } from "@/server/studio/continuation-api";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const deps = apiDeps();
  return withDueFlows(await withScheduledAgents(await handleSweep(request, deps), deps), deps);
}
