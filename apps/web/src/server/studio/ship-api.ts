import type { ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function handleExport(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("the download"));
}

export function handleStartShip(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("shipping"));
}

export function handleShipDecision(
  _request: Request,
  _runId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("ship approvals"));
}

export function handleReportPublication(
  _request: Request,
  _slug: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "sharing") ?? studioNotImplemented("reporting a page"));
}

export function handleRevokePublication(
  _request: Request,
  _publicationId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env, "sharing") ?? studioNotImplemented("revoking a link"));
}
