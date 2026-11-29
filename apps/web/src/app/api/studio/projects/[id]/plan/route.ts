import { apiDeps } from "@/server/deps";
import { handleStudioPlan, studioAskDeps } from "@/server/studio/ask-api";

export const maxDuration = 120;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/plan">,
): Promise<Response> {
  const { id } = await context.params;
  return handleStudioPlan(request, id, apiDeps(), studioAskDeps());
}
