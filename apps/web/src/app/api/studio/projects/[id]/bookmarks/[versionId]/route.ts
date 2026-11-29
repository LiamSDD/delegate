import { apiDeps } from "@/server/deps";
import { handleRemoveBookmark, handleSetBookmark } from "@/server/studio/settings-api";

type Context = RouteContext<"/api/studio/projects/[id]/bookmarks/[versionId]">;

export async function PUT(request: Request, context: Context): Promise<Response> {
  const { id, versionId } = await context.params;
  return handleSetBookmark(request, id, versionId, apiDeps());
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const { id, versionId } = await context.params;
  return handleRemoveBookmark(request, id, versionId, apiDeps());
}
