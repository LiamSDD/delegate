import { handleDeleteMemory, handleUpdateMemory } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/agents/[id]/memory/[memoryId]">,
) {
  const { id, memoryId } = await context.params;
  return handleUpdateMemory(request, id, memoryId, agentStudioDeps());
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/agents/[id]/memory/[memoryId]">,
) {
  const { id, memoryId } = await context.params;
  return handleDeleteMemory(request, id, memoryId, agentStudioDeps());
}
