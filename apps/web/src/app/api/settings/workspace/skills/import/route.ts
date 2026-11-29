import { handleImportSkill } from "@/server/workspace-profile-api";
import { workspaceProfileDeps } from "@/server/workspace-profile-deps";

export const maxDuration = 30;

export function POST(request: Request): Promise<Response> {
  return handleImportSkill(request, workspaceProfileDeps());
}
