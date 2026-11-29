import { apiDeps } from "@/server/deps";
import { handleReportHostedApp } from "@/server/studio/hosted-apps";

export async function POST(request: Request, context: RouteContext<"/api/hosted/[id]/report">) {
  const { id } = await context.params;
  return handleReportHostedApp(request, id, { api: apiDeps(), env: process.env });
}
