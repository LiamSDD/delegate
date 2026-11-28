import { oauthDeps } from "@/server/oauth/deps";
import { handleToken } from "@/server/oauth/token";

export function POST(request: Request): Promise<Response> {
  return handleToken(request, oauthDeps());
}
