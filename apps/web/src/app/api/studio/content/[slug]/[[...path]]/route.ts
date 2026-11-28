import { apiDeps } from "@/server/deps";
import { handleHostedContent } from "@/server/studio/preview-api";

type Context = RouteContext<"/api/studio/content/[slug]/[[...path]]">;

async function content(request: Request, context: Context): Promise<Response> {
  const { slug, path } = await context.params;
  return handleHostedContent(request, slug, path, apiDeps());
}

export const GET = content;
export const HEAD = content;
export const POST = content;
export const PUT = content;
export const PATCH = content;
export const DELETE = content;
export const OPTIONS = content;
