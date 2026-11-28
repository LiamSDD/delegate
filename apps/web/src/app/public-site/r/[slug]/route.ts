import { siteDeps } from "@delegate/public-sites/deps";
import { handleReport } from "@delegate/public-sites/handlers";

export const maxDuration = 30;

export async function POST(request: Request, context: RouteContext<"/public-site/r/[slug]">) {
  const { slug } = await context.params;
  return handleReport(request, slug, siteDeps());
}
