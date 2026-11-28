import { handleRotateWebhookToken } from "@/server/agents/api";
import { agentsDeps } from "@/server/deps";

export const maxDuration = 30;

interface AgentRouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: AgentRouteContext) {
  const { id } = await context.params;
  return handleRotateWebhookToken(request, id, agentsDeps());
}
