import { handleAgentActivity } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/activity">) {
  const { id } = await context.params;
  return handleAgentActivity(request, id, agentStudioDeps());
}
