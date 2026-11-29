import { apiDeps } from "@/server/deps";
import { handleRunDraft } from "@/server/studio/projects-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/runs/[runId]/draft">,
) {
  const { id, runId } = await context.params;
  return handleRunDraft(request, id, runId, apiDeps());
}
