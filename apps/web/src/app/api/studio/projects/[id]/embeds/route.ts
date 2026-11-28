import { apiDeps } from "@/server/deps";
import { handleCreateEmbed, handleListEmbeds } from "@/server/studio/embeds";

export const maxDuration = 300;

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/embeds">,
) {
  const { id } = await context.params;
  return handleListEmbeds(request, id, apiDeps());
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/embeds">,
) {
  const { id } = await context.params;
  return handleCreateEmbed(request, id, apiDeps());
}
