import {
  exportMcpSnippets,
  type ExportContext,
  type ExporterId,
  exportOrigin,
  type McpClientId,
  mcpUrl,
  renderExport,
} from "@delegate/interop/export";

import type { InteropFeature } from "@/flags";

export const INTEGRATION_METHODS = ["mcp", "a2a", "openapi", "webhook", "export"] as const;
export type IntegrationMethod = (typeof INTEGRATION_METHODS)[number];

export const METHOD_LABELS: Record<IntegrationMethod, string> = {
  mcp: "MCP",
  a2a: "A2A",
  openapi: "OpenAPI",
  webhook: "webhooks",
  export: "an exported file",
};

export const METHOD_HEADINGS: Record<IntegrationMethod, string> = {
  export: "Import a file",
  mcp: "Connect over MCP",
  a2a: "Talk agent to agent (A2A)",
  openapi: "Import the OpenAPI document",
  webhook: "Webhooks and HTTP steps",
};

export interface FeatureStep {
  requires: InteropFeature;
  text: string;
}

export interface Integration {
  id: string;
  name: string;
  method: IntegrationMethod;
  steps: readonly string[];
  featureSteps?: readonly FeatureStep[];
  guide?: { href: string; label: string };
  artifact?: ExporterId;
  mcpClient?: McpClientId;
  requires?: readonly InteropFeature[];
  confirmed: boolean;
  docUrl: string;
}

export type EnabledFeatures = Partial<Record<InteropFeature, boolean>>;

const MCP_STEP = "Add a remote MCP server (Streamable HTTP) with the MCP URL below.";
const BEARER_STEP = "Send the header Authorization: Bearer <DELEGATE_TOKEN>.";
const APPROVAL_STEP = "Plans still wait for your approval on the run page; open its webUrl.";

function mcpEntry(
  id: string,
  name: string,
  docUrl: string,
  confirmed: boolean,
  where: string,
): Integration {
  return {
    id,
    name,
    method: "mcp",
    steps: [`In ${name}, ${where}.`, MCP_STEP, BEARER_STEP, APPROVAL_STEP],
    confirmed,
    docUrl,
  };
}

function a2aEntry(id: string, name: string, docUrl: string, how: string): Integration {
  return {
    id,
    name,
    method: "a2a",
    steps: [
      `In ${name}, ${how}.`,
      "Point it at the Agent Card URL below; each mission and saved agent has its own endpoint.",
      BEARER_STEP,
      APPROVAL_STEP,
    ],
    requires: ["a2a"],
    confirmed: true,
    docUrl,
  };
}

function openapiEntry(
  id: string,
  name: string,
  docUrl: string,
  confirmed: boolean,
  how: string,
  version: "3.1" | "3.0" | "2.0",
): Integration {
  return {
    id,
    name,
    method: "openapi",
    steps: [
      `In ${name}, ${how}.`,
      `Use the OpenAPI ${version} document below.`,
      "Authenticate with an API key in the Authorization header: Bearer <DELEGATE_TOKEN>.",
      "Start a run with POST /runs, then follow it with GET /runs/{runId}.",
    ],
    ...(version === "3.1" ? {} : { requires: ["openapiLegacy"] as const }),
    confirmed,
    docUrl,
  };
}

function webhookEntry(id: string, name: string, docUrl: string, how: string): Integration {
  return {
    id,
    name,
    method: "webhook",
    steps: [
      `In ${name}, ${how}.`,
      "Start a run with an HTTP step: POST /api/v1/runs with Authorization: Bearer <DELEGATE_TOKEN>.",
      "To hear back, add a webhook endpoint in Settings, Webhooks (or POST /api/v1/hooks) for run.completed.",
    ],
    confirmed: false,
    docUrl,
  };
}

export const INTEGRATIONS: readonly Integration[] = [
  {
    id: "openclaw",
    name: "OpenClaw",
    method: "export",
    artifact: "skill",
    steps: [
      "Download the two skill files and put them in a folder named delegate, with api.md under references/.",
      "Copy the folder into your OpenClaw skills directory.",
      "Set DELEGATE_TOKEN in OpenClaw's environment; the skill declares it as its primary key.",
      "Or add Delegate as an MCP server with mcp.servers.delegate, transport streamable-http.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://docs.openclaw.ai/tools/skills",
  },
  {
    id: "hermes",
    name: "Hermes Agent",
    method: "export",
    artifact: "skill",
    steps: [
      "Download the two skill files into ~/.hermes/skills/delegate/, with api.md under references/.",
      "Hermes asks for DELEGATE_TOKEN the first time the skill runs.",
      "Or add Delegate under mcp_servers in ~/.hermes/config.yaml.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://hermes-agent.nousresearch.com/docs/user-guide/features/skills",
  },
  {
    id: "n8n",
    name: "n8n",
    method: "export",
    artifact: "n8n",
    steps: [
      "Download the workflow and import it in n8n (Workflows, Import from file).",
      "Create a Header Auth credential named Delegate: name Authorization, value Bearer <DELEGATE_TOKEN>.",
      'POST {"message": "..."} to the Webhook node. The Wait node resumes when Delegate reports the run finished.',
      "n8n must be reachable from the internet for Delegate to resume it.",
    ],
    requires: ["exports", "a2a"],
    confirmed: true,
    docUrl: "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/",
  },
  {
    id: "n8n-mcp",
    name: "n8n AI Agent (MCP Client Tool)",
    method: "export",
    artifact: "mcp-snippets",
    mcpClient: "n8n-mcp-client",
    steps: [
      "Download the node and paste it into an AI Agent workflow, connected as a tool.",
      "Create a Bearer Auth credential named Delegate with <DELEGATE_TOKEN>.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl:
      "https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.toolmcp/",
  },
  {
    id: "gohighlevel",
    name: "GoHighLevel",
    method: "mcp",
    steps: [
      "In a HighLevel AI Agent, open Tools, MCP and add a server.",
      MCP_STEP,
      "Choose Bearer authentication with <DELEGATE_TOKEN>.",
    ],
    featureSteps: [
      {
        requires: "gohighlevel",
        text: "For a workflow step that waits for a saved agent's reply, create a HighLevel Marketplace app with Delegate's custom workflow action; the guide has the action's fields.",
      },
    ],
    guide: { href: "/docs/guides/gohighlevel", label: "Delegate's GoHighLevel guide" },
    confirmed: true,
    docUrl: "https://marketplace.gohighlevel.com/docs/marketplace-modules/CustomActions",
  },
  webhookEntry(
    "zapier",
    "Zapier",
    "https://docs.zapier.com/platform/build/hook-trigger",
    "use Webhooks by Zapier, or a REST Hook trigger",
  ),
  mcpEntry("make", "Make", "https://help.make.com", true, "add the MCP Client app to a scenario"),
  openapiEntry(
    "pipedream",
    "Pipedream",
    "https://pipedream.com/docs/workflows/building-workflows/actions/",
    false,
    "call the API from an HTTP request step",
    "3.1",
  ),
  mcpEntry(
    "activepieces",
    "Activepieces",
    "https://www.activepieces.com/docs",
    true,
    "add the MCP Client piece",
  ),
  mcpEntry(
    "openai-agents-sdk",
    "OpenAI Agents SDK",
    "https://openai.github.io/openai-agents-python/mcp/",
    true,
    "create an MCPServerStreamableHttp (or hostedMcpTool) with the URL and header",
  ),
  {
    id: "claude-code",
    name: "Claude Code",
    method: "export",
    artifact: "mcp-snippets",
    mcpClient: "claude-code",
    steps: [
      "Download .mcp.json into your project root, or merge its delegate entry into an existing one.",
      "Replace <DELEGATE_TOKEN>, or write Bearer ${DELEGATE_TOKEN} to read it from the environment.",
      "Run /mcp in Claude Code to check the server.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://code.claude.com/docs/en/mcp",
  },
  {
    id: "codex",
    name: "Codex",
    method: "export",
    artifact: "mcp-snippets",
    mcpClient: "codex",
    steps: [
      "Add the downloaded block to ~/.codex/config.toml.",
      'Or use bearer_token_env_var = "DELEGATE_TOKEN" instead of the header.',
      "Put the downloaded AGENTS.md in your repository so Codex knows when to hand work to Delegate.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
  },
  {
    id: "cursor",
    name: "Cursor",
    method: "export",
    artifact: "mcp-snippets",
    mcpClient: "cursor",
    steps: [
      "Save the download as .cursor/mcp.json in your project.",
      "Or write Bearer ${env:DELEGATE_TOKEN} to read the token from your shell.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://cursor.com/docs/context/mcp",
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot, Gemini CLI, Jules and Devin",
    method: "export",
    artifact: "agents-md",
    steps: [
      "Download AGENTS.md into your repository root.",
      "Coding agents that read AGENTS.md learn Delegate's missions, MCP URL and rules.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://agents.md",
  },
  a2aEntry(
    "google-adk",
    "Google ADK",
    "https://google.github.io/adk-docs/a2a/",
    "create a RemoteA2aAgent",
  ),
  openapiEntry(
    "aws-agentcore",
    "AWS Bedrock AgentCore",
    "https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/what-is-bedrock-agentcore.html",
    true,
    "add a Gateway target from an OpenAPI document, or call the A2A endpoint",
    "3.0",
  ),
  mcpEntry(
    "copilot-studio",
    "Copilot Studio",
    "https://learn.microsoft.com/en-us/microsoft-copilot-studio/agent-extend-action-mcp",
    true,
    "add a tool with the Model Context Protocol wizard (Streamable HTTP)",
  ),
  openapiEntry(
    "azure-ai-foundry",
    "Azure AI Foundry",
    "https://learn.microsoft.com/en-us/azure/ai-foundry/agents/how-to/tools/openapi-spec",
    true,
    "add an OpenAPI tool to the agent",
    "3.0",
  ),
  openapiEntry(
    "power-automate",
    "Power Automate",
    "https://learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition",
    false,
    "create a custom connector from an OpenAPI file",
    "2.0",
  ),
  a2aEntry(
    "langgraph",
    "LangGraph",
    "https://docs.langchain.com/langsmith/server-a2a",
    "call Delegate as a remote A2A agent",
  ),
  a2aEntry(
    "crewai",
    "CrewAI",
    "https://docs.crewai.com/en/learn/a2a-agent-delegation",
    "add an A2AClientConfig for the remote agent",
  ),
  mcpEntry(
    "autogen",
    "AutoGen / AG2",
    "https://microsoft.github.io/autogen/stable/reference/python/autogen_ext.tools.mcp.html",
    false,
    "use the MCP workbench with StreamableHttpServerParams",
  ),
  mcpEntry(
    "llamaindex",
    "LlamaIndex",
    "https://docs.llamaindex.ai/en/stable/api_reference/tools/mcp/",
    false,
    "load the tools with McpToolSpec and a BasicMCPClient",
  ),
  {
    id: "dify",
    name: "Dify",
    method: "export",
    artifact: "dify",
    steps: [
      "Download the DSL file and import it (Studio, Import DSL file).",
      "Open the HTTP Request node and replace <DELEGATE_TOKEN> in its API key.",
      "Run the workflow with a goal; it answers with the run and its webUrl.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://docs.dify.ai/en/cli/create-and-update-apps-from-dsl-files",
  },
  mcpEntry("flowise", "Flowise", "https://docs.flowiseai.com", true, "add a Custom MCP tool node"),
  mcpEntry(
    "langflow",
    "Langflow",
    "https://docs.langflow.org/mcp-client",
    true,
    "add the MCP Tools component",
  ),
  webhookEntry(
    "botpress",
    "Botpress",
    "https://botpress.com/docs",
    "add an Execute Code or API call card",
  ),
  mcpEntry(
    "voiceflow",
    "Voiceflow",
    "https://docs.voiceflow.com",
    true,
    "add an MCP tool to the agent",
  ),
  openapiEntry(
    "relevance-ai",
    "Relevance AI",
    "https://relevanceai.com/docs",
    false,
    "create a tool from an API step",
    "3.1",
  ),
  webhookEntry("lindy", "Lindy", "https://docs.lindy.ai", "add an HTTP request action"),
  mcpEntry("gumloop", "Gumloop", "https://docs.gumloop.com", true, "add an MCP node"),
  openapiEntry(
    "stack-ai",
    "Stack AI",
    "https://docs.stack-ai.com",
    false,
    "add an API tool to the workflow",
    "3.1",
  ),
  {
    id: "vapi",
    name: "Vapi",
    method: "export",
    artifact: "mcp-snippets",
    mcpClient: "vapi",
    steps: [
      "Create a tool with the downloaded JSON (POST /tool, or the dashboard).",
      "Add the tool id to the assistant's model.toolIds.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://docs.vapi.ai/tools/mcp",
  },
  mcpEntry("retell", "Retell", "https://docs.retellai.com", true, "add an MCP server to the agent"),
  mcpEntry(
    "agentforce",
    "Salesforce Agentforce",
    "https://www.salesforce.com/agentforce/",
    true,
    "register an MCP server (beta)",
  ),
  mcpEntry(
    "hubspot-breeze",
    "HubSpot Breeze",
    "https://developers.hubspot.com/docs",
    true,
    "connect an MCP server to the Breeze agent",
  ),
  {
    id: "oracle-agent-spec",
    name: "Oracle Agent Spec (LangGraph, AutoGen, CrewAI adapters)",
    method: "export",
    artifact: "oracle-agent-spec",
    steps: [
      "Download the Agent Spec JSON (agentspec_version 25.4.1).",
      "Set your own model endpoint in llm_config and replace <DELEGATE_TOKEN> in the transport header.",
      "Load it with pyagentspec or an adapter; the agent reaches Delegate through MCP.",
    ],
    requires: ["exports"],
    confirmed: true,
    docUrl: "https://oracle.github.io/agent-spec/",
  },
];

export function unconfirmedNote(integration: Integration): string | null {
  return integration.confirmed
    ? null
    : `Not yet confirmed: uses ${METHOD_LABELS[integration.method]}, check their docs`;
}

export function integrationSteps(integration: Integration, enabled: EnabledFeatures): string[] {
  return [
    ...integration.steps,
    ...(integration.featureSteps ?? []).flatMap((step) =>
      enabled[step.requires] === true ? [step.text] : [],
    ),
  ];
}

export function missingFeatures(
  integration: Integration,
  enabled: EnabledFeatures,
): InteropFeature[] {
  return (integration.requires ?? []).filter((feature) => enabled[feature] !== true);
}

export interface IntegrationValue {
  label: string;
  value: string;
}

export function integrationValues(
  integration: Integration,
  ctx: ExportContext,
): IntegrationValue[] {
  const origin = exportOrigin(ctx);
  const auth = { label: "Header", value: `Authorization: Bearer ${ctx.tokenPlaceholder}` };
  switch (integration.method) {
    case "mcp":
      return [{ label: "MCP URL", value: mcpUrl(ctx) }, auth];
    case "a2a":
      return [
        { label: "Agent Card", value: `${origin}/.well-known/agent-card.json` },
        { label: "Autopilot endpoint", value: `${origin}/a2a/missions/autopilot` },
        auth,
      ];
    case "openapi":
      return [
        { label: "OpenAPI 3.1", value: `${origin}/api/v1/openapi.json` },
        { label: "OpenAPI 3.0", value: `${origin}/api/v1/openapi-3.0.json` },
        { label: "Swagger 2.0", value: `${origin}/api/v1/swagger.json` },
        auth,
      ];
    case "webhook":
      return [
        { label: "Start a run", value: `POST ${origin}/api/v1/runs` },
        { label: "Subscribe", value: `POST ${origin}/api/v1/hooks` },
        auth,
      ];
    case "export":
      return integration.mcpClient === undefined ? [] : [{ label: "MCP URL", value: mcpUrl(ctx) }];
  }
}

export interface ExportDownload {
  filename: string;
  mime: string;
  content: string;
}

const MIME: Record<string, string> = {
  markdown: "text/markdown",
  json: "application/json",
  json5: "application/json5",
  yaml: "application/yaml",
  toml: "application/toml",
};

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

export function exportDownloads(integration: Integration, ctx: ExportContext): ExportDownload[] {
  if (integration.artifact === undefined) return [];
  if (integration.artifact === "mcp-snippets" && integration.mcpClient !== undefined) {
    const snippet = exportMcpSnippets(ctx)[integration.mcpClient];
    return [
      {
        filename: basename(snippet.file),
        mime: MIME[snippet.language] ?? "text/plain",
        content: snippet.content,
      },
    ];
  }
  return renderExport(integration.artifact, ctx).map((file) => ({
    filename: basename(file.path),
    mime: MIME[file.language] ?? "text/plain",
    content: file.content,
  }));
}
