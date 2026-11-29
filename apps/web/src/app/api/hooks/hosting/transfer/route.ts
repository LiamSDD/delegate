import { apiDeps } from "@/server/deps";
import { handleHostingTransferHook } from "@/server/studio/hosted-apps";

export async function POST(request: Request) {
  return handleHostingTransferHook(request, { api: apiDeps(), env: process.env });
}
