import { apiDeps } from "@/server/deps";
import { handleCodePreviewContent } from "@/server/studio/code-workspace";

type Context = RouteContext<"/api/studio/code/preview/[token]/[[...path]]">;

async function content(request: Request, context: Context): Promise<Response> {
  const { token, path } = await context.params;
  return handleCodePreviewContent(request, token, path, apiDeps());
}

export const GET = content;
export const HEAD = content;
export const POST = content;
export const PUT = content;
export const PATCH = content;
export const DELETE = content;
export const OPTIONS = content;
