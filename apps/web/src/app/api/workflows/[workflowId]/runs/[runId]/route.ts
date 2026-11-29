import { handleWorkflowRun } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowRunRouteContext {
  params: Promise<{ workflowId: string; runId: string }>;
}

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: WorkflowRunRouteContext) {
  const { workflowId, runId } = await context.params;
  return handleWorkflowRun(request, workflowId, runId, flowApiDeps());
}
