import { handleAuthorizeDecision } from "@/server/oauth/authorize";
import { oauthDeps } from "@/server/oauth/deps";

export function POST(request: Request): Promise<Response> {
  return handleAuthorizeDecision(request, oauthDeps());
}
