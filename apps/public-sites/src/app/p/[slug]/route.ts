import { siteDeps } from "@/lib/deps";
import { handleShell } from "@/lib/handlers";

export const maxDuration = 30;

export async function GET(request: Request, context: RouteContext<"/p/[slug]">) {
  const { slug } = await context.params;
  return handleShell(request, slug, siteDeps());
}
