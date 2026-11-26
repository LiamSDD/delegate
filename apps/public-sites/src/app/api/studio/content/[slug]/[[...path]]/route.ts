import { siteDeps } from "@/lib/deps";
import { handleContent } from "@/lib/handlers";

export const maxDuration = 30;

type Context = RouteContext<"/api/studio/content/[slug]/[[...path]]">;

export async function GET(request: Request, context: Context) {
  const { slug, path } = await context.params;
  return handleContent(request, slug, path, siteDeps());
}

export async function HEAD(request: Request, context: Context) {
  const { slug, path } = await context.params;
  return handleContent(request, slug, path, siteDeps());
}
