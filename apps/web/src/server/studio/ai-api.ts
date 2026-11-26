import { AI_ERROR_STATUS, STUDIO_COPY, type AiGatewayResponse } from "@delegate/studio";

import { isStudioEnabled } from "@/flags";

import { NO_STORE, type ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function aiGatewayResponse(body: AiGatewayResponse): Response {
  return Response.json(body, {
    status: body.ok ? 200 : AI_ERROR_STATUS[body.error.code],
    headers: {
      ...NO_STORE,
      "X-Robots-Tag": "noindex, nofollow",
      ...(body.ok || body.error.retryAfterSeconds === undefined
        ? {}
        : { "Retry-After": String(body.error.retryAfterSeconds) }),
    },
  });
}

export function handleAiGateway(
  _request: Request,
  _deps: ApiDeps,
  _env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    aiGatewayResponse({
      ok: false,
      error: { code: "not_available", message: STUDIO_COPY.notAvailable.title },
    }),
  );
}

export function handleAiPreflight(_request: Request, env: Env = process.env): Response {
  return new Response(null, {
    status: isStudioEnabled(env, "aiGateway") ? 501 : 404,
    headers: NO_STORE,
  });
}

export function handleAiKeys(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "aiGateway") ?? studioNotImplemented("AI keys"));
}
