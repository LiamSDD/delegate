import { handleAuthorizationServerMetadata } from "@/server/oauth/metadata";

export function GET(request: Request): Response {
  return handleAuthorizationServerMetadata(request);
}
