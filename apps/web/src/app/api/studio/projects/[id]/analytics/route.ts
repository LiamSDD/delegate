import { apiDeps } from "@/server/deps";
import { handleAppAnalytics } from "@/server/studio/settings-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/analytics">,
): Promise<Response> {
  const { id } = await context.params;
  return handleAppAnalytics(request, id, apiDeps());
}
