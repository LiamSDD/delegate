import { handleArchiveTask, handleUpdateTask } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface TaskRouteContext {
  params: Promise<{ id: string; taskId: string }>;
}

export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: TaskRouteContext) {
  const { id, taskId } = await context.params;
  return handleUpdateTask(request, id, taskId, flowApiDeps());
}

export async function DELETE(request: Request, context: TaskRouteContext) {
  const { id, taskId } = await context.params;
  return handleArchiveTask(request, id, taskId, flowApiDeps());
}
