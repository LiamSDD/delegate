import { handleCreateAgent, handleListAgents } from "@/server/agents/api";
import { agentsDeps } from "@/server/deps";

export const maxDuration = 300;

export function GET(request: Request): Promise<Response> {
  return handleListAgents(request, agentsDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateAgent(request, agentsDeps());
}
