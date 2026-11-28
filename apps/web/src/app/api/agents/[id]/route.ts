import { handleArchiveAgent, handleGetAgent, handleUpdateAgent } from "@/server/agents/api";
import { agentsDeps } from "@/server/deps";

interface AgentRouteContext {
  params: Promise<{ id: string }>;
}

export const maxDuration = 300;

export async function GET(request: Request, context: AgentRouteContext) {
  const { id } = await context.params;
  return handleGetAgent(request, id, agentsDeps());
}

export async function PATCH(request: Request, context: AgentRouteContext) {
  const { id } = await context.params;
  return handleUpdateAgent(request, id, agentsDeps());
}

export async function DELETE(request: Request, context: AgentRouteContext) {
  const { id } = await context.params;
  return handleArchiveAgent(request, id, agentsDeps());
}
