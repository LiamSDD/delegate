import type { ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function handleCreateCodeProject(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "codeTier") ?? studioNotImplemented("code projects"));
}

export function handleGetCodeProject(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "codeTier") ?? studioNotImplemented("code projects"));
}

export function handleCodeChange(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "codeTier") ?? studioNotImplemented("code changes"));
}

export function handleSandboxUsage(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "codeTier") ?? studioNotImplemented("sandbox usage"));
}
