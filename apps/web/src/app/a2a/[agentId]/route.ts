import { handleA2aRequest } from "@/server/a2a/backend";
import { a2aDeps } from "@/server/a2a/deps";

export const maxDuration = 300;

interface AgentRouteContext {
  params: Promise<{ agentId: string }>;
}

export async function POST(request: Request, context: AgentRouteContext): Promise<Response> {
  const { agentId } = await context.params;
  return handleA2aRequest(request, { kind: "agent", ref: agentId }, a2aDeps());
}
