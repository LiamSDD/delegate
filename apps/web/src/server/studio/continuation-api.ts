import type { ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function handleContinue(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    guardStudio(env, "queueContinuation") ?? studioNotImplemented("queued continuation"),
  );
}

export function handleSweep(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("the retention sweep"));
}
