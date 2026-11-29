import { robotsResponse } from "@delegate/public-sites/site";

import { offPublicHost } from "@/lib/public-host";

export function GET(request: Request) {
  return offPublicHost(request) ?? robotsResponse();
}
