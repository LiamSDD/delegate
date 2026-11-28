import { handleA2aRequest } from "@/server/a2a/backend";
import { a2aDeps } from "@/server/a2a/deps";

export const maxDuration = 300;

interface MissionRouteContext {
  params: Promise<{ missionId: string }>;
}

export async function POST(request: Request, context: MissionRouteContext): Promise<Response> {
  const { missionId } = await context.params;
  return handleA2aRequest(request, { kind: "mission", missionId }, a2aDeps());
}
