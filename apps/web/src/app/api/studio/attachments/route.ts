import { apiDeps } from "@/server/deps";
import { handleUploadAttachment } from "@/server/studio/attachments/api";

export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return handleUploadAttachment(request, apiDeps());
}
