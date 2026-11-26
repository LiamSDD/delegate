import { apiDeps } from "@/server/deps";
import { handleReportPublication } from "@/server/studio/ship-api";

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/publications/[slug]/report">,
) {
  const { slug } = await context.params;
  return handleReportPublication(request, slug, apiDeps());
}
