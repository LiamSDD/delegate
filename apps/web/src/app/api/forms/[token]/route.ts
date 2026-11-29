import { handleFormSubmit } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface FormRouteContext {
  params: Promise<{ token: string }>;
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request, context: FormRouteContext) {
  const { token } = await context.params;
  return handleFormSubmit(request, token, flowApiDeps());
}
