import { handleExportWorkspace } from "@/server/workspace-profile-api";
import { workspaceProfileDeps } from "@/server/workspace-profile-deps";

export const maxDuration = 60;

export function GET(request: Request): Promise<Response> {
  return handleExportWorkspace(request, workspaceProfileDeps());
}
