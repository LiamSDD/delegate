import { CDN_CACHE, homeHtml, htmlResponse } from "@delegate/public-sites/site";

import { offPublicHost } from "@/lib/public-host";

export function GET(request: Request) {
  return offPublicHost(request) ?? htmlResponse(homeHtml(), { cache: CDN_CACHE });
}
