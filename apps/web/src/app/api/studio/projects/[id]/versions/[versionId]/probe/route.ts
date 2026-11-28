import { apiDeps } from "@/server/deps";
import { handleBrowserProbe } from "@/server/studio/projects-api";

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/versions/[versionId]/probe">,
) {
  const { id, versionId } = await context.params;
  return handleBrowserProbe(request, id, versionId, apiDeps());
}
