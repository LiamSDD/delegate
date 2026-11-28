import { apiDeps } from "@/server/deps";
import { handleRevokePublication } from "@/server/studio/ship-api";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/studio/publications/[slug]">,
) {
  const { slug } = await context.params;
  return handleRevokePublication(request, slug, apiDeps());
}
