import { oauthDeps } from "@/server/oauth/deps";
import { handleRegister } from "@/server/oauth/register";

export function POST(request: Request): Promise<Response> {
  return handleRegister(request, oauthDeps());
}
