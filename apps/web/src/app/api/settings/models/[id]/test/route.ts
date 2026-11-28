import { modelSettingsDeps } from "@/server/deps";
import { handleTestCredential } from "@/server/model-settings-api";

export const maxDuration = 30;

export async function POST(
  request: Request,
  context: RouteContext<"/api/settings/models/[id]/test">,
) {
  const { id } = await context.params;
  return handleTestCredential(request, id, modelSettingsDeps());
}
