import { getAppDatabase } from "@/server/db";
import { handleBeacon } from "@/server/studio/analytics";

type Context = RouteContext<"/api/analytics/v1/[projectId]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { projectId } = await context.params;
  return handleBeacon(request, projectId, { app: getAppDatabase });
}

export const POST = handle;
export const OPTIONS = handle;
