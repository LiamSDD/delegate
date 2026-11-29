import { handleImportAgent } from "@/server/agents/studio-api";
import { agentStudioDeps } from "@/server/deps";

export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
  return handleImportAgent(request, agentStudioDeps());
}
