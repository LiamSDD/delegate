import { handleEmbedLoader } from "@delegate/public-sites/embed-loader";

export function GET(request: Request): Response {
  return handleEmbedLoader(request);
}
