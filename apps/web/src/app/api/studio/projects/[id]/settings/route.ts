import { apiDeps } from "@/server/deps";
import {
  handleDeleteProject,
  handleGetProjectSettings,
  handleSaveProjectSettings,
} from "@/server/studio/settings-api";

type Context = RouteContext<"/api/studio/projects/[id]/settings">;

export async function GET(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleGetProjectSettings(request, id, apiDeps());
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleSaveProjectSettings(request, id, apiDeps());
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  return handleDeleteProject(request, id, apiDeps());
}
