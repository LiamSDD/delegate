import { handleCreateTask, handleListTasks } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface TasksRouteContext {
  params: Promise<{ id: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, context: TasksRouteContext) {
  const { id } = await context.params;
  return handleListTasks(request, id, flowApiDeps());
}

export async function POST(request: Request, context: TasksRouteContext) {
  const { id } = await context.params;
  return handleCreateTask(request, id, flowApiDeps());
}
