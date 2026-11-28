import type { ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function handleStartCodeShip(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    guardStudio(env, "codeTier") ??
      guardStudio(env, "fullStack") ??
      studioNotImplemented("going live with a code project"),
  );
}

export function handleCodeShipDecision(
  _request: Request,
  _runId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(
    guardStudio(env, "codeTier") ??
      guardStudio(env, "fullStack") ??
      studioNotImplemented("code go-live approvals"),
  );
}
