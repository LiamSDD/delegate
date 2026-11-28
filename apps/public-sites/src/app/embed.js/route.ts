import { handleEmbedLoader } from "@/lib/embed-loader";

export function GET(request: Request): Response {
  return handleEmbedLoader(request);
}
