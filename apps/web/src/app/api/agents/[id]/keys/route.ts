import { handleCreateKey, handleListKeys } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/keys">) {
  const { id } = await context.params;
  return handleListKeys(request, id, agentStudioDeps());
}

export async function POST(request: Request, context: RouteContext<"/api/agents/[id]/keys">) {
  const { id } = await context.params;
  return handleCreateKey(request, id, agentStudioDeps());
}
