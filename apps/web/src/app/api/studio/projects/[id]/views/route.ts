import { apiDeps } from "@/server/deps";
import { handlePageViews } from "@/server/studio/settings-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/views">,
): Promise<Response> {
  const { id } = await context.params;
  return handlePageViews(request, id, apiDeps());
}
