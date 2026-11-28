import { handleProtectedResourceMetadata } from "@/server/oauth/metadata";

export function GET(request: Request): Response {
  return handleProtectedResourceMetadata(request);
}
