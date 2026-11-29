import { siteDeps } from "@delegate/public-sites/deps";
import { handleEmbedContent } from "@delegate/public-sites/embeds";

import { offPublicHost } from "@/lib/public-host";

export const maxDuration = 30;

type Context = RouteContext<"/public-site/e/[embedId]/[[...path]]">;

export async function GET(request: Request, context: Context) {
  const refused = offPublicHost(request);
  if (refused !== null) return refused;
  const { embedId, path } = await context.params;
  return handleEmbedContent(request, embedId, path, siteDeps());
}

export async function HEAD(request: Request, context: Context) {
  const refused = offPublicHost(request);
  if (refused !== null) return refused;
  const { embedId, path } = await context.params;
  return handleEmbedContent(request, embedId, path, siteDeps());
}
