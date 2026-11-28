import { apiDeps } from "@/server/deps";
import { handleBranchProject } from "@/server/studio/projects-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/branch">,
) {
  const { id } = await context.params;
  return handleBranchProject(request, id, apiDeps());
}
