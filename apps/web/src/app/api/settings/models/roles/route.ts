import { modelSettingsDeps } from "@/server/deps";
import { handleSetRoles } from "@/server/model-settings-api";

export function PUT(request: Request): Promise<Response> {
  return handleSetRoles(request, modelSettingsDeps());
}
