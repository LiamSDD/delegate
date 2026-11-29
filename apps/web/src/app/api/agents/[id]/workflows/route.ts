import { handleCreateWorkflow, handleListAgentWorkflows } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowsRouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: WorkflowsRouteContext) {
  const { id } = await context.params;
  return handleListAgentWorkflows(request, id, flowApiDeps());
}

export async function POST(request: Request, context: WorkflowsRouteContext) {
  const { id } = await context.params;
  return handleCreateWorkflow(request, id, flowApiDeps());
}
