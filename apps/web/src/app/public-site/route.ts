import { CDN_CACHE, homeHtml, htmlResponse } from "@delegate/public-sites/site";

export function GET() {
  return htmlResponse(homeHtml(), { cache: CDN_CACHE });
}
