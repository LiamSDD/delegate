import { apiDeps } from "@/server/deps";
import { handleCodeChange } from "@/server/studio/code-api";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/code/projects/[id]/changes">,
) {
  const { id } = await context.params;
  return handleCodeChange(request, id, apiDeps());
}
