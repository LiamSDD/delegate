import { isStudioEnabled } from "@/flags";

import type { ApiDeps } from "../api";
import { plainUnavailable } from "./http";

type Env = Record<string, string | undefined>;

export function handlePreviewContent(
  _request: Request,
  _token: string,
  _path: readonly string[] | undefined,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(plainUnavailable(isStudioEnabled(env) ? 501 : 404));
}

export function handleHostedContent(
  _request: Request,
  _slug: string,
  _path: readonly string[] | undefined,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(plainUnavailable(isStudioEnabled(env, "sharing") ? 501 : 404));
}
