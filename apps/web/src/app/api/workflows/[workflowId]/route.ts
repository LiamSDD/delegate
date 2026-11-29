import { handleArchiveWorkflow, handleGetWorkflow, handleUpdateWorkflow } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowRouteContext {
  params: Promise<{ workflowId: string }>;
}

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: WorkflowRouteContext) {
  const { workflowId } = await context.params;
  return handleGetWorkflow(request, workflowId, flowApiDeps());
}

export async function PUT(request: Request, context: WorkflowRouteContext) {
  const { workflowId } = await context.params;
  return handleUpdateWorkflow(request, workflowId, flowApiDeps());
}

export async function DELETE(request: Request, context: WorkflowRouteContext) {
  const { workflowId } = await context.params;
  return handleArchiveWorkflow(request, workflowId, flowApiDeps());
}
