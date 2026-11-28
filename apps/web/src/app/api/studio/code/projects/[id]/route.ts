import { apiDeps } from "@/server/deps";
import { handleGetCodeProject } from "@/server/studio/code-api";

export const maxDuration = 300;

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/code/projects/[id]">,
) {
  const { id } = await context.params;
  return handleGetCodeProject(request, id, apiDeps());
}
