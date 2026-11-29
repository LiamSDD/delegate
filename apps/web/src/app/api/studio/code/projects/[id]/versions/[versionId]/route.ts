import { apiDeps } from "@/server/deps";
import { handleGetCodeVersion } from "@/server/studio/code-workspace";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/code/projects/[id]/versions/[versionId]">,
) {
  const { id, versionId } = await context.params;
  return handleGetCodeVersion(request, id, versionId, apiDeps());
}
