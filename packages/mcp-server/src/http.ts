import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { createDelegateMcpServer, type DelegateBackend, type ServerOptions } from "./server";
import {
  handleStateless2026,
  MCP_REVISION_2026,
  mcpRevisionOf,
  type ModernMethod,
} from "./stateless-2026";
import { TASK_METHODS } from "./tasks";
import { listAgentSummaries } from "./tools/registry";

export const MCP_MAX_BODY_BYTES = 256 * 1024;

function jsonRpcError(status: number, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id: null },
    { status, headers: { "Cache-Control": "no-store", Allow: "POST" } },
  );
}

export function mcpMethodNotAllowed(): Response {
  return jsonRpcError(405, -32000, "This MCP endpoint is stateless: send JSON-RPC over POST.");
}

function bearerChallenge(
  resourceMetadataUrl?: string,
  scope?: string,
  invalidToken = false,
): string {
  return [
    'Bearer realm="delegate"',
    ...(invalidToken ? ['error="invalid_token"'] : []),
    ...(resourceMetadataUrl === undefined ? [] : [`resource_metadata="${resourceMetadataUrl}"`]),
    ...(scope === undefined ? [] : [`scope="${scope}"`]),
  ].join(", ");
}

export function mcpUnauthorized(
  resourceMetadataUrl?: string,
  options: { scope?: string; invalidToken?: boolean } = {},
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message:
          "Missing or invalid API token. Create one in Delegate under Settings → Connections and send it as 'Authorization: Bearer <token>'.",
      },
      id: null,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "WWW-Authenticate": bearerChallenge(
          resourceMetadataUrl,
          options.scope,
          options.invalidToken === true,
        ),
      },
    },
  );
}

function parsedBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export async function handleMcpHttpRequest(
  request: Request,
  backend: DelegateBackend,
  options: ServerOptions,
  modernMethods: Readonly<Record<string, ModernMethod>> = {},
): Promise<Response> {
  if (request.method !== "POST") return mcpMethodNotAllowed();
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MCP_MAX_BODY_BYTES)
    return jsonRpcError(413, -32600, "Request body too large.");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MCP_MAX_BODY_BYTES)
    return jsonRpcError(413, -32600, "Request body too large.");
  const body = parsedBody(text);
  if (
    options.revisions?.stateless2026 === true &&
    mcpRevisionOf(request, body) === MCP_REVISION_2026
  )
    return handleStateless2026(body, request.headers, backend, options, {
      ...(options.revisions.tasks === true ? TASK_METHODS : {}),
      ...modernMethods,
    });
  const server = createDelegateMcpServer(backend, options, await listAgentSummaries(backend));
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    maxRequestBodySize: MCP_MAX_BODY_BYTES,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(
      new Request(request.url, { method: "POST", headers: request.headers, body: text }),
    );
  } finally {
    await transport.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}
