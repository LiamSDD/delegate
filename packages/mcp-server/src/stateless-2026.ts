import { type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { type DelegateBackend, type ServerOptions } from "./backend";
import { SERVER_INFO, SERVER_INSTRUCTIONS } from "./server";
import { type DelegateTool, toolInputSchema } from "./tools/define";
import { delegateTools, listAgentSummaries } from "./tools/registry";

export const MCP_REVISION_2026 = "2026-07-28" as const;
export type McpRevision = typeof MCP_REVISION_2026 | "legacy";

export const MCP_LEGACY_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
export const MCP_SUPPORTED_VERSIONS = [MCP_REVISION_2026, ...MCP_LEGACY_VERSIONS] as const;

export const MCP_2026_HEADERS = {
  protocolVersion: "mcp-protocol-version",
  method: "mcp-method",
  name: "mcp-name",
} as const;

export const MCP_2026_META = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientInfo: "io.modelcontextprotocol/clientInfo",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  serverInfo: "io.modelcontextprotocol/serverInfo",
} as const;

export const MCP_2026_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  headerMismatch: -32020,
  missingRequiredClientCapability: -32021,
  unsupportedProtocolVersion: -32022,
} as const;

const NAMED_METHODS: ReadonlySet<string> = new Set(["tools/call", "resources/read", "prompts/get"]);
const BASE64_SENTINEL = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/;

type JsonRpcId = string | number;

const MessageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number().int()]).optional(),
  method: z.string().min(1).max(200),
  params: z.record(z.string(), z.unknown()).optional(),
});
type Message = z.infer<typeof MessageSchema>;

const MetaSchema = z.object({
  [MCP_2026_META.protocolVersion]: z.string().min(1).max(40),
  [MCP_2026_META.clientCapabilities]: z.record(z.string(), z.unknown()),
});

export interface ModernRequest {
  id: JsonRpcId;
  method: string;
  params: Record<string, unknown>;
  capabilities: Record<string, unknown>;
}

export type ModernMethod = (
  request: ModernRequest,
  context: {
    backend: DelegateBackend;
    options: ServerOptions;
    tools: () => Promise<DelegateTool[]>;
  },
) => Promise<Response | null>;

function metaOf(body: unknown): Record<string, unknown> | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const params = (body as { params?: unknown }).params;
  if (typeof params !== "object" || params === null) return undefined;
  const meta = (params as { _meta?: unknown })._meta;
  return typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>) : undefined;
}

export function mcpRevisionOf(request: Request, body: unknown): McpRevision {
  const header = request.headers.get(MCP_2026_HEADERS.protocolVersion)?.trim() ?? null;
  if (header === MCP_REVISION_2026) return MCP_REVISION_2026;
  if (header !== null && (MCP_LEGACY_VERSIONS as readonly string[]).includes(header))
    return "legacy";
  return metaOf(body)?.[MCP_2026_META.protocolVersion] === undefined ? "legacy" : MCP_REVISION_2026;
}

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

export function rpcError(
  status: number,
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      ...(id === null ? {} : { id }),
      error: { code, message, ...(data === undefined ? {} : { data }) },
    }),
    { status, headers: JSON_HEADERS },
  );
}

export function rpcResult(id: JsonRpcId, result: object): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        ...result,
        _meta: { [MCP_2026_META.serverInfo]: SERVER_INFO },
      },
    }),
    { status: 200, headers: JSON_HEADERS },
  );
}

function decodedName(value: string): string | null {
  const encoded = BASE64_SENTINEL.exec(value);
  if (encoded === null) return value;
  try {
    return Buffer.from(encoded[1] ?? "", "base64").toString("utf8");
  } catch {
    return null;
  }
}

function headerProblem(message: Message, headers: Headers, version: string): string | null {
  const protocol = headers.get(MCP_2026_HEADERS.protocolVersion);
  if (protocol === null) return "The MCP-Protocol-Version header is missing.";
  if (protocol.trim() !== version)
    return `Header mismatch: MCP-Protocol-Version '${protocol}' does not match the body's protocol version '${version}'.`;
  const method = headers.get(MCP_2026_HEADERS.method);
  if (method === null) return "The Mcp-Method header is missing.";
  if (method !== message.method)
    return `Header mismatch: Mcp-Method header value '${method}' does not match body value '${message.method}'.`;
  if (!NAMED_METHODS.has(message.method)) return null;
  const source = message.params?.name ?? message.params?.uri;
  const raw = headers.get(MCP_2026_HEADERS.name);
  if (raw === null) return "The Mcp-Name header is missing.";
  const name = decodedName(raw);
  if (name === null || name !== source)
    return `Header mismatch: Mcp-Name header value does not match the body's ${message.method === "resources/read" ? "uri" : "name"}.`;
  return null;
}

const CallSchema = z.object({
  name: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

function issuesOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

export function callModernTool(
  request: ModernRequest,
  tools: DelegateTool[],
): { tool: DelegateTool; input: Record<string, unknown> } | Response {
  const call = CallSchema.safeParse(request.params);
  if (!call.success)
    return rpcError(
      400,
      request.id,
      MCP_2026_ERRORS.invalidParams,
      `Invalid tools/call params: ${issuesOf(call.error)}`,
    );
  const tool = tools.find((candidate) => candidate.name === call.data.name);
  if (tool === undefined)
    return rpcError(
      200,
      request.id,
      MCP_2026_ERRORS.invalidParams,
      `Unknown tool: ${call.data.name.slice(0, 80)}`,
    );
  const input = call.data.arguments ?? {};
  const checked = z.object(tool.shape).safeParse(input);
  if (!checked.success)
    return rpcError(
      200,
      request.id,
      MCP_2026_ERRORS.invalidParams,
      `Invalid arguments for ${tool.name}: ${issuesOf(checked.error)}`,
    );
  return { tool, input };
}

const CORE_METHODS: Record<string, ModernMethod> = {
  "server/discover": (request, { options }) =>
    Promise.resolve(
      rpcResult(request.id, {
        supportedVersions: [...MCP_SUPPORTED_VERSIONS],
        capabilities: {
          tools: {},
          ...(options.revisions?.tasks === true
            ? { extensions: { "io.modelcontextprotocol/tasks": {} } }
            : {}),
        },
        instructions: SERVER_INSTRUCTIONS,
      }),
    ),
  ping: (request) => Promise.resolve(rpcResult(request.id, {})),
  "tools/list": async (request, { tools }) =>
    rpcResult(request.id, {
      tools: (await tools()).map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: toolInputSchema(tool),
        ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
      })),
    }),
  "tools/call": async (request, { tools }) => {
    const found = callModernTool(request, await tools());
    if (found instanceof Response) return found;
    const result: CallToolResult = await found.tool.call(found.input);
    return rpcResult(request.id, { ...result });
  },
};

export async function handleStateless2026(
  body: unknown,
  headers: Headers,
  backend: DelegateBackend,
  options: ServerOptions,
  extraMethods: Readonly<Record<string, ModernMethod>> = {},
): Promise<Response> {
  const origin = headers.get("origin");
  if (origin !== null && options.origin !== undefined && origin !== options.origin)
    return rpcError(
      403,
      null,
      MCP_2026_ERRORS.invalidRequest,
      "This origin may not call the MCP endpoint.",
    );
  const parsed = MessageSchema.safeParse(body);
  if (!parsed.success)
    return rpcError(
      400,
      null,
      MCP_2026_ERRORS.invalidRequest,
      "The body is not a JSON-RPC 2.0 request.",
    );
  const message = parsed.data;
  if (message.id === undefined) return new Response(null, { status: 202 });
  const meta = MetaSchema.safeParse(message.params?._meta);
  if (!meta.success)
    return rpcError(
      400,
      message.id,
      MCP_2026_ERRORS.invalidParams,
      `Every request needs _meta["${MCP_2026_META.protocolVersion}"] and _meta["${MCP_2026_META.clientCapabilities}"].`,
    );
  const version = meta.data[MCP_2026_META.protocolVersion];
  const problem = headerProblem(message, headers, version);
  if (problem !== null) return rpcError(400, message.id, MCP_2026_ERRORS.headerMismatch, problem);
  if (version !== MCP_REVISION_2026)
    return rpcError(
      400,
      message.id,
      MCP_2026_ERRORS.unsupportedProtocolVersion,
      "Unsupported protocol version",
      {
        supported: [...MCP_SUPPORTED_VERSIONS],
        requested: version,
      },
    );
  const extra = extraMethods[message.method];
  const core = CORE_METHODS[message.method];
  if (extra === undefined && core === undefined)
    return rpcError(
      404,
      message.id,
      MCP_2026_ERRORS.methodNotFound,
      `Method not found: ${message.method.slice(0, 80)}`,
    );
  let cached: DelegateTool[] | undefined;
  const tools = async () => {
    cached ??= delegateTools(backend, options, await listAgentSummaries(backend));
    return cached;
  };
  const request: ModernRequest = {
    id: message.id,
    method: message.method,
    params: message.params ?? {},
    capabilities: meta.data[MCP_2026_META.clientCapabilities],
  };
  const context = { backend, options, tools };
  try {
    const answered = extra === undefined ? null : await extra(request, context);
    if (answered !== null) return answered;
    return (
      (core === undefined ? null : await core(request, context)) ??
      rpcError(500, message.id, MCP_2026_ERRORS.internalError, "Internal error")
    );
  } catch (error) {
    console.error(
      "mcp 2026 request failed",
      message.method,
      error instanceof Error ? error.name : "",
    );
    return rpcError(500, message.id, MCP_2026_ERRORS.internalError, "Internal error");
  }
}
