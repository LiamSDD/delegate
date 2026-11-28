import { siteDeps } from "@delegate/public-sites/deps";
import { handleContent } from "@delegate/public-sites/handlers";

export const maxDuration = 30;

type Context = RouteContext<"/public-site/api/studio/content/[slug]/[[...path]]">;

export async function GET(request: Request, context: Context) {
  const { slug, path } = await context.params;
  return handleContent(request, slug, path, siteDeps());
}

export async function HEAD(request: Request, context: Context) {
  const { slug, path } = await context.params;
  return handleContent(request, slug, path, siteDeps());
}
