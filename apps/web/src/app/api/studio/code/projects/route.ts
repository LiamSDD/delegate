import { apiDeps } from "@/server/deps";
import { handleCreateCodeProject } from "@/server/studio/code-api";

export const maxDuration = 300;

export function POST(request: Request) {
  return handleCreateCodeProject(request, apiDeps());
}
