import { handleEmbedLoader } from "@delegate/public-sites/embed-loader";

import { offPublicHost } from "@/lib/public-host";

export function GET(request: Request): Response {
  return offPublicHost(request) ?? handleEmbedLoader(request);
}
