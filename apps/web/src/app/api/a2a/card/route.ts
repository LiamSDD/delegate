import { handlePlatformCard } from "@/server/a2a/backend";

export function GET(request: Request): Response {
  return handlePlatformCard(request, { interop: { env: process.env } });
}
