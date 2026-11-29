import { handleCreateSkill } from "@/server/workspace-profile-api";
import { workspaceProfileDeps } from "@/server/workspace-profile-deps";

export function POST(request: Request): Promise<Response> {
  return handleCreateSkill(request, workspaceProfileDeps());
}
