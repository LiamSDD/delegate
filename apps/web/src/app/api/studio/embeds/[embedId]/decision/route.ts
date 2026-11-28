import { apiDeps } from "@/server/deps";
import { handleEmbedDecision } from "@/server/studio/embeds";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/embeds/[embedId]/decision">,
) {
  const { embedId } = await context.params;
  return handleEmbedDecision(request, embedId, apiDeps());
}
