import { handleDeleteMemory, handleListMemory } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/memory">) {
  const { id } = await context.params;
  return handleListMemory(request, id, agentStudioDeps());
}

export async function DELETE(request: Request, context: RouteContext<"/api/agents/[id]/memory">) {
  const { id } = await context.params;
  return handleDeleteMemory(request, id, null, agentStudioDeps());
}
