import { getAppDatabase } from "@/server/db";
import { serveDataApi } from "@/server/studio/data/rest-api";

type Context = RouteContext<"/api/data/v1/[...path]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  return serveDataApi(request, path, { app: getAppDatabase });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
