import { apiDeps } from "@/server/deps";
import { handleStartShip } from "@/server/studio/ship-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/ship">,
) {
  const { id } = await context.params;
  return handleStartShip(request, id, apiDeps());
}
