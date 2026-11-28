import { handleRunAgent } from "@/server/agents/api";
import { agentsDeps } from "@/server/deps";

interface AgentRouteContext {
  params: Promise<{ id: string }>;
}

export const maxDuration = 300;

export async function POST(request: Request, context: AgentRouteContext) {
  const { id } = await context.params;
  return handleRunAgent(request, id, agentsDeps());
}
