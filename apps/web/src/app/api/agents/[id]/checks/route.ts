import { handleListChecks, handleRunChecks } from "@/server/agents/checks";
import { agentStudioDeps } from "@/server/deps";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/checks">) {
  const { id } = await context.params;
  return handleListChecks(request, id, agentStudioDeps());
}

export async function POST(request: Request, context: RouteContext<"/api/agents/[id]/checks">) {
  const { id } = await context.params;
  return handleRunChecks(request, id, agentStudioDeps());
}
