import { handleFlowsDelivery } from "@/server/flows/delivery";
import { flowApiDeps } from "@/server/flows/route-deps";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
  return handleFlowsDelivery(request, flowApiDeps().api);
}
