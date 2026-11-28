import { apiDeps } from "@/server/deps";
import { handleExport } from "@/server/studio/ship-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/export">,
) {
  const { id } = await context.params;
  return handleExport(request, id, apiDeps());
}
