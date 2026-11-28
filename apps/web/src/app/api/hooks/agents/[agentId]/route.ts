import { agentHookLimiter, handleAgentHook } from "@/server/agents/hooks";
import { agentsDeps } from "@/server/deps";

export const maxDuration = 300;

interface HookRouteContext {
  params: Promise<{ agentId: string }>;
}

export async function POST(request: Request, context: HookRouteContext) {
  const { agentId } = await context.params;
  return handleAgentHook(request, agentId, { ...agentsDeps(), hookLimiter: agentHookLimiter() });
}
