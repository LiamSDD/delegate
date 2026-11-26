import { apiDeps } from "@/server/deps";
import { handleStartCodeShip } from "@/server/studio/code-ship-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/code/projects/[id]/ship">,
) {
  const { id } = await context.params;
  return handleStartCodeShip(request, id, apiDeps());
}
