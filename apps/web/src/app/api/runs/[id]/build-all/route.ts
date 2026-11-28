import { apiDeps } from "@/server/deps";
import { handleBuildAll } from "@/server/studio/build-from-api";

export const maxDuration = 300;

export async function POST(request: Request, context: RouteContext<"/api/runs/[id]/build-all">) {
  const { id } = await context.params;
  return handleBuildAll(request, id, apiDeps());
}
