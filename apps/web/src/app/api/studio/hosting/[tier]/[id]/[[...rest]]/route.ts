import { hostingDeps } from "@/server/deps";
import { handleProjectHosting } from "@/server/studio/hosting";

export const maxDuration = 300;

type Context = RouteContext<"/api/studio/hosting/[tier]/[id]/[[...rest]]">;

async function handle(request: Request, context: Context): Promise<Response> {
  const { tier, id, rest } = await context.params;
  return handleProjectHosting(request, hostingDeps(), { tier, id, rest: rest ?? [] });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
