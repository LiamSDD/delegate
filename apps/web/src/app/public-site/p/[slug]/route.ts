import { siteDeps } from "@delegate/public-sites/deps";
import { handleShell } from "@delegate/public-sites/handlers";

import { offPublicHost } from "@/lib/public-host";

export const maxDuration = 30;

export async function GET(request: Request, context: RouteContext<"/public-site/p/[slug]">) {
  const refused = offPublicHost(request);
  if (refused !== null) return refused;
  const { slug } = await context.params;
  return handleShell(request, slug, siteDeps());
}
