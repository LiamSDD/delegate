import { handleRevokeKey } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/agents/[id]/keys/[keyId]">,
) {
  const { id, keyId } = await context.params;
  return handleRevokeKey(request, id, keyId, agentStudioDeps());
}
