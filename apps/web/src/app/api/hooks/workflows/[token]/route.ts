import { handleWorkflowHook } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface WorkflowHookRouteContext {
  params: Promise<{ token: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request, context: WorkflowHookRouteContext) {
  const { token } = await context.params;
  return handleWorkflowHook(request, token, flowApiDeps());
}
