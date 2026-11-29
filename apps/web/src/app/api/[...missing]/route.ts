import { handleUnknownApiRoute } from "@/server/api-not-found";

function unknown(request: Request): Promise<Response> {
  return Promise.resolve(handleUnknownApiRoute(request));
}

export const GET = unknown;
export const POST = unknown;
export const PUT = unknown;
export const PATCH = unknown;
export const DELETE = unknown;
