import { apiDeps } from "@/server/deps";
import { handleHostedContent } from "@/server/studio/preview-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/content/[slug]/[[...path]]">,
) {
  const { slug, path } = await context.params;
  return handleHostedContent(request, slug, path, apiDeps());
}
