import { apiDeps } from "@/server/deps";
import { handlePreviewContent } from "@/server/studio/preview-api";

export async function GET(
  request: Request,
  context: RouteContext<"/api/studio/preview/[token]/[[...path]]">,
) {
  const { token, path } = await context.params;
  return handlePreviewContent(request, token, path, apiDeps());
}
