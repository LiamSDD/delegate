import { apiError } from "./api";

export const UNKNOWN_API_PATH_ECHO_MAX_CHARS = 200;

export function handleUnknownApiRoute(request: Request): Response {
  const path = new URL(request.url).pathname.slice(0, UNKNOWN_API_PATH_ECHO_MAX_CHARS);
  return apiError(
    404,
    "not_found",
    `No API route answers ${request.method} ${path}. The public API is described at /api/v1/openapi.json.`,
    { headers: { "X-Robots-Tag": "noindex, nofollow" } },
  );
}
