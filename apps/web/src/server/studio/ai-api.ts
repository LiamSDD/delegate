import { type AiGatewayResponse } from "@delegate/studio";
import { gatewayResponse } from "@delegate/runtime/server";

import type { ApiDeps } from "../api";
import {
  serveAiGateway,
  serveAiPreflight,
  STORE_AI_PARTS,
  type AiGatewayParts,
} from "./ai/gateway";
import { serveAiKeys, STORE_KEY_PARTS, type AiKeyParts } from "./ai/keys";

type Env = Record<string, string | undefined>;

export function aiGatewayResponse(body: AiGatewayResponse): Response {
  return gatewayResponse(body);
}

export function handleAiGateway(
  request: Request,
  deps: ApiDeps,
  env: Env = process.env,
  parts: AiGatewayParts = STORE_AI_PARTS,
): Promise<Response> {
  return serveAiGateway(request, deps, env, parts);
}

export function handleAiPreflight(request: Request, env: Env = process.env): Response {
  return serveAiPreflight(request, env);
}

export function handleAiKeys(
  request: Request,
  projectId: string,
  deps: ApiDeps,
  env: Env = process.env,
  parts: AiKeyParts = STORE_KEY_PARTS,
): Promise<Response> {
  return serveAiKeys(request, projectId, deps, env, parts);
}
