import { apiDeps } from "@/server/deps";
import { serveProjectData } from "@/server/studio/data/owner-api";

type Context = RouteContext<"/api/studio/projects/[id]/data/[[...path]]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { id, path } = await context.params;
  return serveProjectData(request, id, path ?? [], apiDeps());
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
