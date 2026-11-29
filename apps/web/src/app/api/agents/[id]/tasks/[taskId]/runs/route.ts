import { handleRunTask, handleTaskRuns } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface TaskRunsRouteContext {
  params: Promise<{ id: string; taskId: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, context: TaskRunsRouteContext) {
  const { id, taskId } = await context.params;
  return handleTaskRuns(request, id, taskId, flowApiDeps());
}

export async function POST(request: Request, context: TaskRunsRouteContext) {
  const { id, taskId } = await context.params;
  return handleRunTask(request, id, taskId, flowApiDeps());
}
