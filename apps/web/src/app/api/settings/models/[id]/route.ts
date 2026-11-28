import { modelSettingsDeps } from "@/server/deps";
import { handleDeleteCredential } from "@/server/model-settings-api";

export async function DELETE(request: Request, context: RouteContext<"/api/settings/models/[id]">) {
  const { id } = await context.params;
  return handleDeleteCredential(request, id, modelSettingsDeps());
}
