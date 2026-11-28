export const packageName = "@delegate/mcp-server" as const;

export {
  BackendError,
  createDelegateMcpServer,
  SERVER_INFO,
  WAIT_DEFAULT_SECONDS,
  WAIT_MAX_SECONDS,
  type AgentToolSummary,
  type DelegateBackend,
  type ServerOptions,
} from "./server";
export {
  handleStateless2026,
  MCP_2026_ERRORS,
  MCP_2026_HEADERS,
  MCP_2026_META,
  MCP_REVISION_2026,
  MCP_SUPPORTED_VERSIONS,
  mcpRevisionOf,
  type McpRevision,
  type ModernMethod,
} from "./stateless-2026";
export { agentToolName, delegateTools } from "./tools/registry";
export {
  detailedTask,
  MCP_TASK_STATUSES,
  MCP_TASKS_EXTENSION,
  type McpTask,
  type McpTaskStatus,
  TASK_METHODS,
  taskFromRun,
} from "./tasks";
export { type DelegateTool } from "./tools/define";
export {
  handleMcpHttpRequest,
  MCP_MAX_BODY_BYTES,
  mcpMethodNotAllowed,
  mcpUnauthorized,
} from "./http";
export { restBackend, STDIO_MISSIONS } from "./rest-backend";
export {
  registerStudioTools,
  STUDIO_TOOL_NAMES,
  type StudioBackend,
  type StudioEmbedCreated,
  type StudioEmbedRequest,
  type StudioFilesView,
  type StudioProjectView,
  type StudioStarted,
} from "./tools/studio";
