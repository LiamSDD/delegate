import { apiDeps } from "@/server/deps";
import { handleListPublicLinks, handlePublishPublic } from "@/server/studio/public-api";

export const maxDuration = 300;

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/public">,
) {
  const { id } = await context.params;
  return handleListPublicLinks(request, id, apiDeps());
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/public">,
) {
  const { id } = await context.params;
  return handlePublishPublic(request, id, apiDeps());
}
