import { modelSettingsDeps } from "@/server/deps";
import { handleModelsOverview, handleSaveCredential } from "@/server/model-settings-api";

export const maxDuration = 30;

export function GET(request: Request): Promise<Response> {
  return handleModelsOverview(request, modelSettingsDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleSaveCredential(request, modelSettingsDeps());
}
