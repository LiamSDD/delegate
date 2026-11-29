import { handleDeleteSkill, handleUpdateSkill } from "@/server/workspace-profile-api";
import { workspaceProfileDeps } from "@/server/workspace-profile-deps";

type Context = RouteContext<"/api/settings/workspace/skills/[id]">;

export async function PUT(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleUpdateSkill(request, id, workspaceProfileDeps());
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleDeleteSkill(request, id, workspaceProfileDeps());
}
