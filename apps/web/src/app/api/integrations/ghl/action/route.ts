import { agentHookLimiter } from "@/server/agents/hooks";
import { agentsDeps } from "@/server/deps";
import { handleGhlAction } from "@/server/integrations/ghl";

export const maxDuration = 300;

export async function POST(request: Request) {
  return handleGhlAction(request, { ...agentsDeps(), hookLimiter: agentHookLimiter() });
}
