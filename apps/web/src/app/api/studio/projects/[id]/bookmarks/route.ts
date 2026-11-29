import { apiDeps } from "@/server/deps";
import { handleListBookmarks } from "@/server/studio/settings-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/bookmarks">,
): Promise<Response> {
  const { id } = await context.params;
  return handleListBookmarks(request, id, apiDeps());
}
