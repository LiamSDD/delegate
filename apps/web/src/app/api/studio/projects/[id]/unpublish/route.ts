import { apiDeps } from "@/server/deps";
import { handleUnpublishAll } from "@/server/studio/settings-api";

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/unpublish">,
): Promise<Response> {
  const { id } = await context.params;
  return handleUnpublishAll(request, id, apiDeps());
}
