import { handleCancelWorkflowRun } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowRunCancelContext {
  params: Promise<{ workflowId: string; runId: string }>;
}

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: WorkflowRunCancelContext) {
  const { workflowId, runId } = await context.params;
  return handleCancelWorkflowRun(request, workflowId, runId, flowApiDeps());
}
