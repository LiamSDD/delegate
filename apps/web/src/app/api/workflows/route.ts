import { handleListWorkspaceWorkflows } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleListWorkspaceWorkflows(request, flowApiDeps());
}
