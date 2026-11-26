import { apiDeps } from "@/server/deps";
import { handleCreateChange } from "@/server/studio/projects-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/changes">,
) {
  const { id } = await context.params;
  return handleCreateChange(request, id, apiDeps());
}
