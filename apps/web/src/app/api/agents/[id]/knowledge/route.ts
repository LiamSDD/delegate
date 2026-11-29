import { handleAddKnowledge, handleListKnowledge } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export const maxDuration = 120;

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/knowledge">) {
  const { id } = await context.params;
  return handleListKnowledge(request, id, agentStudioDeps());
}

export async function POST(request: Request, context: RouteContext<"/api/agents/[id]/knowledge">) {
  const { id } = await context.params;
  return handleAddKnowledge(request, id, agentStudioDeps());
}
