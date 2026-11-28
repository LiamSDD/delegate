import { handleAgentCard } from "@/server/a2a/backend";
import { a2aDeps } from "@/server/a2a/deps";

interface AgentCardContext {
  params: Promise<{ agentId: string }>;
}

export async function GET(request: Request, context: AgentCardContext): Promise<Response> {
  const { agentId } = await context.params;
  return handleAgentCard(request, agentId, a2aDeps());
}
