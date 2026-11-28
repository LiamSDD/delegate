import { apiDeps } from "@/server/deps";
import { handleActivateEmbed } from "@/server/studio/embeds";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/embeds/[embedId]/activation">,
) {
  const { embedId } = await context.params;
  return handleActivateEmbed(request, embedId, apiDeps());
}
