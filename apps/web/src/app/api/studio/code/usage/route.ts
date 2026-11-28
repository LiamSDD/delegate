import { apiDeps } from "@/server/deps";
import { handleSandboxUsage } from "@/server/studio/code-api";

export const maxDuration = 300;

export function GET(request: Request) {
  return handleSandboxUsage(request, apiDeps());
}
