import { handleRerunWorkflowRun } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowRunRerunContext {
  params: Promise<{ workflowId: string; runId: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request, context: WorkflowRunRerunContext) {
  const { workflowId, runId } = await context.params;
  return handleRerunWorkflowRun(request, workflowId, runId, flowApiDeps());
}
