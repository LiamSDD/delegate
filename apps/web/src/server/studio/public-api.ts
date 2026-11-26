import { STUDIO_PUBLIC_COPY } from "@delegate/studio";

import type { ApiDeps } from "../api";
import { guardStudio, requestOrigin, studioError, studioNotImplemented } from "./http";
import { studioPublicOrigin } from "./public-origin";

type Env = Record<string, string | undefined>;

function guardPublicLinks(request: Request, env: Env): Response | null {
  const off = guardStudio(env, "publicLinks");
  if (off !== null) return off;
  const origin = studioPublicOrigin(requestOrigin(request), env);
  return origin.enabled
    ? null
    : studioError(503, "public_origin_unset", STUDIO_PUBLIC_COPY.originUnset);
}

export function handlePublishPublic(
  request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardPublicLinks(request, env) ?? studioNotImplemented("public links"));
}

export function handlePublicDecision(
  request: Request,
  _runId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    guardPublicLinks(request, env) ?? studioNotImplemented("public link approvals"),
  );
}

export function handleRemovePublicLink(
  request: Request,
  _linkId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    guardPublicLinks(request, env) ?? studioNotImplemented("removing a public link"),
  );
}
