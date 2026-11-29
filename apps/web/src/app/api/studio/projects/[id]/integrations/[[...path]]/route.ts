import { apiDeps } from "@/server/deps";
import { serveIntegrations } from "@/server/studio/data/integrations";

type Context = RouteContext<"/api/studio/projects/[id]/integrations/[[...path]]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { id, path } = await context.params;
  return serveIntegrations(request, id, path ?? [], apiDeps());
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
