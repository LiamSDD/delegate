import { exportAgentsMd } from "./agents-md";
import { type ExportContext, type ExportFile } from "./context";
import { exportDifyDsl } from "./dify";
import { exportMcpSnippets, MCP_CLIENT_IDS } from "./mcp-snippets";
import { exportN8nWorkflow } from "./n8n";
import { exportOracleAgentSpec } from "./oracle-agent-spec";
import { exportSkillFolder } from "./skill";

export * from "./agents-md";
export * from "./context";
export * from "./dify";
export * from "./mcp-snippets";
export * from "./n8n";
export * from "./oracle-agent-spec";
export * from "./skill";
export * from "./yaml";

export const EXPORTER_IDS = [
  "skill",
  "agents-md",
  "mcp-snippets",
  "n8n",
  "dify",
  "oracle-agent-spec",
] as const;
export type ExporterId = (typeof EXPORTER_IDS)[number];

const EXTENSIONS: Record<ExportFile["language"], string> = {
  markdown: "md",
  json: "json",
  json5: "json5",
  yaml: "yaml",
  toml: "toml",
};

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function renderExport(id: ExporterId, ctx: ExportContext): ExportFile[] {
  switch (id) {
    case "skill":
      return Object.entries(exportSkillFolder(ctx)).map(([path, content]) => ({
        path,
        language: "markdown",
        content,
      }));
    case "agents-md":
      return [{ path: "AGENTS.md", language: "markdown", content: exportAgentsMd(ctx) }];
    case "mcp-snippets": {
      const snippets = exportMcpSnippets(ctx);
      return MCP_CLIENT_IDS.map((client) => ({
        path: `${client}.${EXTENSIONS[snippets[client].language]}`,
        language: snippets[client].language,
        content: snippets[client].content,
      }));
    }
    case "n8n":
      return [
        {
          path: "delegate-n8n-workflow.json",
          language: "json",
          content: pretty(exportN8nWorkflow(ctx)),
        },
      ];
    case "dify":
      return [{ path: "delegate-dify.yml", language: "yaml", content: exportDifyDsl(ctx) }];
    case "oracle-agent-spec":
      return [
        {
          path: "delegate-agentspec.json",
          language: "json",
          content: pretty(exportOracleAgentSpec(ctx)),
        },
      ];
  }
}
