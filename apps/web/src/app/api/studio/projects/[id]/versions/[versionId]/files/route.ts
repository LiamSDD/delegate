import { apiDeps } from "@/server/deps";
import { handleVersionFiles } from "@/server/studio/projects-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/versions/[versionId]/files">,
) {
  const { id, versionId } = await context.params;
  return handleVersionFiles(request, id, versionId, apiDeps());
}
