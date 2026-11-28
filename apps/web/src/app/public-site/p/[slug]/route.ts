import { siteDeps } from "@delegate/public-sites/deps";
import { handleShell } from "@delegate/public-sites/handlers";

export const maxDuration = 30;

export async function GET(request: Request, context: RouteContext<"/public-site/p/[slug]">) {
  const { slug } = await context.params;
  return handleShell(request, slug, siteDeps());
}
