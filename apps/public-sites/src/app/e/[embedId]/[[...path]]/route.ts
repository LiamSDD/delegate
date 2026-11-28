import { siteDeps } from "@/lib/deps";
import { handleEmbedContent } from "@/lib/embeds";

export const maxDuration = 30;

type Context = RouteContext<"/e/[embedId]/[[...path]]">;

export async function GET(request: Request, context: Context) {
  const { embedId, path } = await context.params;
  return handleEmbedContent(request, embedId, path, siteDeps());
}

export async function HEAD(request: Request, context: Context) {
  const { embedId, path } = await context.params;
  return handleEmbedContent(request, embedId, path, siteDeps());
}
