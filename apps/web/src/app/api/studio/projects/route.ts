import { apiDeps } from "@/server/deps";
import { handleCreateProject, handleListProjects } from "@/server/studio/projects-api";

export const maxDuration = 300;

export function GET(request: Request): Promise<Response> {
  return handleListProjects(request, apiDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateProject(request, apiDeps());
}
