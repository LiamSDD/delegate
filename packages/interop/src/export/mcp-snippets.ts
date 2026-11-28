import {
  agentToolName,
  bearer,
  DELEGATE_SERVER_NAME,
  type ExportContext,
  type ExportFile,
  mcpUrl,
  scrubTokens,
  scrubValue,
} from "./context";
import { N8N_MCP_CLIENT_NODE } from "./n8n";
import { toYaml } from "./yaml";

export const MCP_CLIENT_IDS = [
  "claude-code",
  "cursor",
  "codex",
  "openclaw",
  "hermes",
  "vapi",
  "n8n-mcp-client",
] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

export interface McpSnippet {
  file: string;
  language: ExportFile["language"];
  content: string;
}

function json(value: unknown): string {
  return `${JSON.stringify(scrubValue(value), null, 2)}\n`;
}

function toml(ctx: ExportContext): string {
  return [
    `[mcp_servers.${DELEGATE_SERVER_NAME}]`,
    `url = ${JSON.stringify(mcpUrl(ctx))}`,
    `http_headers = { "Authorization" = ${JSON.stringify(bearer(ctx))} }`,
    "",
  ].join("\n");
}

function n8nTools(ctx: ExportContext): Record<string, unknown> {
  if (ctx.agent === undefined) return { include: "all" };
  return {
    include: "selected",
    includeTools: [agentToolName(ctx.agent), "get_run", "wait_for_run"],
  };
}

export function exportMcpSnippets(ctx: ExportContext): Record<McpClientId, McpSnippet> {
  const url = mcpUrl(ctx);
  const headers = { Authorization: bearer(ctx) };
  return {
    "claude-code": {
      file: ".mcp.json",
      language: "json",
      content: json({ mcpServers: { [DELEGATE_SERVER_NAME]: { type: "http", url, headers } } }),
    },
    cursor: {
      file: ".cursor/mcp.json",
      language: "json",
      content: json({ mcpServers: { [DELEGATE_SERVER_NAME]: { url, headers } } }),
    },
    codex: { file: "~/.codex/config.toml", language: "toml", content: scrubTokens(toml(ctx)) },
    openclaw: {
      file: "~/.openclaw/openclaw.json",
      language: "json5",
      content: json({
        mcp: {
          servers: { [DELEGATE_SERVER_NAME]: { url, transport: "streamable-http", headers } },
        },
      }),
    },
    hermes: {
      file: "~/.hermes/config.yaml",
      language: "yaml",
      content: scrubTokens(toYaml({ mcp_servers: { [DELEGATE_SERVER_NAME]: { url, headers } } })),
    },
    vapi: {
      file: "vapi-mcp-tool.json",
      language: "json",
      content: json({ type: "mcp", server: { url, headers }, metadata: { protocol: "shttp" } }),
    },
    "n8n-mcp-client": {
      file: "n8n-mcp-client-node.json",
      language: "json",
      content: json({
        nodes: [
          {
            parameters: {
              endpointUrl: url,
              serverTransport: "httpStreamable",
              authentication: "bearerAuth",
              ...n8nTools(ctx),
              options: {},
            },
            name: "Delegate MCP",
            type: N8N_MCP_CLIENT_NODE.type,
            typeVersion: N8N_MCP_CLIENT_NODE.typeVersion,
            position: [0, 0],
            credentials: { httpBearerAuth: { name: "Delegate" } },
            notes: `Bearer Auth credential named Delegate, token ${ctx.tokenPlaceholder}.`,
          },
        ],
        connections: {},
      }),
    },
  };
}
