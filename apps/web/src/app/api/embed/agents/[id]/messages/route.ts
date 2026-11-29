import { handleEmbedMessage } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/embed/agents/[id]/messages">,
) {
  const { id } = await context.params;
  return handleEmbedMessage(request, id, agentStudioDeps());
}
