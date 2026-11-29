import { handleDeleteKnowledge } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/agents/[id]/knowledge/[knowledgeId]">,
) {
  const { id, knowledgeId } = await context.params;
  return handleDeleteKnowledge(request, id, knowledgeId, agentStudioDeps());
}
