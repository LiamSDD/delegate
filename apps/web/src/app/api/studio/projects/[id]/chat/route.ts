import { apiDeps } from "@/server/deps";
import { handleStudioChat, studioAskDeps } from "@/server/studio/ask-api";

export const maxDuration = 120;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/chat">,
): Promise<Response> {
  const { id } = await context.params;
  return handleStudioChat(request, id, apiDeps(), studioAskDeps());
}
