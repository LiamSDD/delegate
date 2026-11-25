import { apiDeps } from "@/server/deps";
import { handleGetVersion } from "@/server/studio/projects-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/versions/[versionId]">,
) {
  const { id, versionId } = await context.params;
  return handleGetVersion(request, id, versionId, apiDeps());
}
