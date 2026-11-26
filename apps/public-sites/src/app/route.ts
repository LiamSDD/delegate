import { CDN_CACHE, homeHtml, htmlResponse } from "@/lib/site";

export function GET() {
  return htmlResponse(homeHtml(), { cache: CDN_CACHE });
}
