import { apiDeps } from "@/server/deps";
import { handleCodeExport } from "@/server/studio/code-workspace";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/code/projects/[id]/export">,
) {
  const { id } = await context.params;
  return handleCodeExport(request, id, apiDeps());
}
