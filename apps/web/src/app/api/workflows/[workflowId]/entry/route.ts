import { handleRotateEntry } from "@/server/flows/api";
import { flowApiDeps } from "@/server/flows/route-deps";

interface EntryRouteContext {
  params: Promise<{ workflowId: string }>;
}

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: EntryRouteContext) {
  const { workflowId } = await context.params;
  return handleRotateEntry(request, workflowId, flowApiDeps());
}
