import { apiDeps } from "@/server/deps";
import { handleUploadDataset } from "@/server/studio/projects-api";

export const maxDuration = 60;

export async function POST(
  request: Request,
  context: RouteContext<"/api/studio/projects/[id]/datasets">,
) {
  const { id } = await context.params;
  return handleUploadDataset(request, id, apiDeps());
}
