import { handleExportAgent } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/export">) {
  const { id } = await context.params;
  return handleExportAgent(request, id, agentStudioDeps());
}
