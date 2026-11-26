import type { ApiDeps } from "../api";
import { guardStudio, studioNotImplemented } from "./http";

type Env = Record<string, string | undefined>;

export function handleListProjects(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("the project list"));
}

export function handleCreateProject(
  _request: Request,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("project creation"));
}

export function handleGetProject(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("the project view"));
}

export function handleCreateChange(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("change requests"));
}

export function handleBranchProject(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("branching a project"));
}

export function handleUploadDataset(
  _request: Request,
  _projectId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("CSV uploads"));
}

export function handleGetVersion(
  _request: Request,
  _projectId: string,
  _versionId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("the version view"));
}

export function handleBrowserProbe(
  _request: Request,
  _projectId: string,
  _versionId: string,
  _deps: ApiDeps,
  env: Env = process.env,
): Promise<Response> {
  return Promise.resolve(guardStudio(env) ?? studioNotImplemented("browser check reports"));
}
