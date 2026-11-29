import { apiDeps } from "@/server/deps";
import { handleMoveHead } from "@/server/studio/projects-api";

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/head">,
) {
  const { id } = await context.params;
  return handleMoveHead(request, id, apiDeps());
}
