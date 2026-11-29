import { handleGetWorkspace, handleSaveWorkspace } from "@/server/workspace-profile-api";
import { workspaceProfileDeps } from "@/server/workspace-profile-deps";

export function GET(request: Request): Promise<Response> {
  return handleGetWorkspace(request, workspaceProfileDeps());
}

export function PATCH(request: Request): Promise<Response> {
  return handleSaveWorkspace(request, workspaceProfileDeps());
}
