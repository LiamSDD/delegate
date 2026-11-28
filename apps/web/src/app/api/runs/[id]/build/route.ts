import { apiDeps } from "@/server/deps";
import { handleBuild } from "@/server/studio/build-from-api";

export const maxDuration = 300;

export async function POST(request: Request, context: RouteContext<"/api/runs/[id]/build">) {
  const { id } = await context.params;
  return handleBuild(request, id, apiDeps());
}
