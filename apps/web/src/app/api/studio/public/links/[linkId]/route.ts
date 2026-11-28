import { apiDeps } from "@/server/deps";
import { handleRemovePublicLink } from "@/server/studio/public-api";

export const maxDuration = 300;

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/studio/public/links/[linkId]">,
) {
  const { linkId } = await context.params;
  return handleRemovePublicLink(request, linkId, apiDeps());
}
