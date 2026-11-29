import { apiDeps } from "@/server/deps";
import { handleWorkspaceSearch } from "@/server/search";

export function GET(request: Request): Promise<Response> {
  return handleWorkspaceSearch(request, apiDeps());
}
