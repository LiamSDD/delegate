# MCP client snippets: sources (read 2026-11-28)

- Claude Code, https://code.claude.com/docs/en/mcp: `.mcp.json` `{mcpServers: {<name>: {type: "http", url, headers}}}`; `${VAR}` expands in `url` and `headers`.
- Cursor, https://cursor.com/docs/context/mcp: `.cursor/mcp.json` `{mcpServers: {<name>: {url, headers}}}`; `${env:VAR}` interpolation.
- Codex, https://learn.chatgpt.com/docs/extend/mcp?surface=cli: `[mcp_servers.<name>]` with `url`, `bearer_token_env_var`, `http_headers`, `env_http_headers` in `~/.codex/config.toml`.
- OpenClaw, https://docs.openclaw.ai/tools/mcp: `mcp.servers.<name>` with `url`, `transport: "streamable-http"`, `auth: "oauth"`. The page mentions header settings without showing their syntax: `headers` is not yet confirmed.
- Hermes Agent, https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp: `mcp_servers.<name>.url` and `headers` in `~/.hermes/config.yaml`, or `auth: oauth`.
- Vapi, https://docs.vapi.ai/tools/mcp: `{type: "mcp", server: {url, headers}, metadata: {protocol: "shttp"}}`.
- n8n MCP Client Tool, `@n8n/n8n-nodes-langchain@2.49.8` node definitions: type `@n8n/n8n-nodes-langchain.mcpClientTool`, version 1.4, `endpointUrl`, `serverTransport: "httpStreamable"`, `authentication: "bearerAuth"` with credential `httpBearerAuth`, `include` / `includeTools`.
- Every snippet carries `Bearer <DELEGATE_TOKEN>` literally, never an environment reference, so a copied file always shows where the token goes.
