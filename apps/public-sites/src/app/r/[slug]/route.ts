import { siteDeps } from "@/lib/deps";
import { handleReport } from "@/lib/handlers";

export const maxDuration = 30;

export async function POST(request: Request, context: RouteContext<"/r/[slug]">) {
  const { slug } = await context.params;
  return handleReport(request, slug, siteDeps());
}
