import { apiDeps } from "@/server/deps";
import { handleAiKeys } from "@/server/studio/ai-api";

type Context = RouteContext<"/api/studio/projects/[id]/ai-keys">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleAiKeys(request, id, apiDeps());
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
