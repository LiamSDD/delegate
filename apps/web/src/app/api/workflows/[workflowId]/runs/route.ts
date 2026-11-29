import { handleListWorkflowRuns, handleManualRun } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowRunsRouteContext {
  params: Promise<{ workflowId: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, context: WorkflowRunsRouteContext) {
  const { workflowId } = await context.params;
  return handleListWorkflowRuns(request, workflowId, flowApiDeps());
}

export async function POST(request: Request, context: WorkflowRunsRouteContext) {
  const { workflowId } = await context.params;
  return handleManualRun(request, workflowId, flowApiDeps());
}
