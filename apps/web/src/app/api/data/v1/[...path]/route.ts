import { serveDataApi } from "@/server/studio/data/rest-api";
import { dataApiRouteDeps } from "@/server/studio/data/route-deps";

type Context = RouteContext<"/api/data/v1/[...path]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  return serveDataApi(request, path, dataApiRouteDeps());
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
