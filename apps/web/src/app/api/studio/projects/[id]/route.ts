import { apiDeps } from "@/server/deps";
import { handleGetProject } from "@/server/studio/projects-api";

export async function GET(request: Request, context: RouteContext<"/api/studio/projects/[id]">) {
  const { id } = await context.params;
  return handleGetProject(request, id, apiDeps());
}
