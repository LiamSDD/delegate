import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  DELEGATE_TOKEN_PLACEHOLDER,
  EXPORTER_IDS,
  type ExportContext,
  exportAgentsMd,
  exportDifyDsl,
  exportMcpSnippets,
  exportN8nWorkflow,
  exportOracleAgentSpec,
  exportSkillFolder,
  MCP_CLIENT_IDS,
  N8N_NODE_TYPES,
  ORACLE_AGENT_SPEC_VERSION,
  renderExport,
  toYaml,
  type YamlValue,
} from "./index";

const GOLDEN = fileURLToPath(new URL("./__golden__/", import.meta.url));
const ORIGIN = "https://delegate.example";

const MISSIONS = [
  {
    id: "company-xray",
    title: "Company X-ray",
    description: "Maps a company from its public site.",
    required: ["url"],
    optional: [],
  },
  {
    id: "autopilot",
    title: "Autopilot",
    description: "Carries a goal through the missions it needs.",
    required: ["goal"],
    optional: ["url"],
  },
] as const;

const AGENT = {
  slug: "support-bot",
  description: "Answers questions about the product docs.",
  spec: { name: "Support bot" },
};

const platform: ExportContext = {
  origin: ORIGIN,
  missions: MISSIONS,
  tokenPlaceholder: DELEGATE_TOKEN_PLACEHOLDER,
};
const agent: ExportContext = { ...platform, agent: AGENT };

const contexts = { platform, agent } as const;

function golden(name: string, actual: string): void {
  const path = join(GOLDEN, name);
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
  }
  expect(existsSync(path), `golden file ${name}`).toBe(true);
  expect(actual, name).toBe(readFileSync(path, "utf8"));
}

function frontmatter(markdown: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (match?.[1] === undefined) throw new Error("no frontmatter");
  return parseYamlSubset(match[1]);
}

function parseScalar(text: string): unknown {
  if (text === "null") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "[]") return [];
  if (text === "{}") return {};
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('"')) return JSON.parse(text) as unknown;
  throw new Error(`unquoted scalar: ${text}`);
}

function parseKey(text: string): string {
  return text.startsWith('"') ? (JSON.parse(text) as string) : text;
}

interface Line {
  indent: number;
  text: string;
}

function parseYamlSubset(source: string): Record<string, unknown> {
  const lines: Line[] = source
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() }));
  let index = 0;
  const KEY = /^("(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_-]*):(?: (.*))?$/;

  function block(indent: number): unknown {
    const first = lines[index];
    if (first === undefined) throw new Error("unexpected end");
    if (first.text.startsWith("- ") || first.text === "-") return sequence(indent);
    return mapping(indent);
  }

  function entry(target: Record<string, unknown>, text: string, indent: number): void {
    const match = KEY.exec(text);
    if (match?.[1] === undefined) throw new Error(`not a key: ${text}`);
    const key = parseKey(match[1]);
    if (match[2] !== undefined) {
      target[key] = parseScalar(match[2]);
      return;
    }
    const next = lines[index];
    if (next === undefined || next.indent <= indent) throw new Error(`empty block for ${key}`);
    target[key] = block(next.indent);
  }

  function mapping(indent: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    while (lines[index] !== undefined && lines[index]?.indent === indent) {
      const line = lines[index];
      if (line === undefined || line.text.startsWith("- ")) break;
      index += 1;
      entry(out, line.text, indent);
    }
    return out;
  }

  function sequence(indent: number): unknown[] {
    const out: unknown[] = [];
    while (lines[index]?.indent === indent && lines[index]?.text.startsWith("- ")) {
      const line = lines[index];
      if (line === undefined) break;
      index += 1;
      const rest = line.text.slice(2);
      if (KEY.test(rest)) {
        const item: Record<string, unknown> = {};
        entry(item, rest, indent + 2);
        while (lines[index]?.indent === indent + 2 && !lines[index]?.text.startsWith("- ")) {
          const next = lines[index];
          if (next === undefined) break;
          index += 1;
          entry(item, next.text, indent + 2);
        }
        out.push(item);
      } else out.push(parseScalar(rest));
    }
    return out;
  }

  const result = mapping(0);
  if (index !== lines.length) throw new Error(`unparsed line: ${lines[index]?.text ?? ""}`);
  return result;
}

describe("the YAML emitter", () => {
  it("writes block YAML that the subset parser reads back unchanged", () => {
    const value: Readonly<Record<string, YamlValue>> = {
      name: "delegate",
      "odd key": 'line one\nline "two"',
      count: 3,
      ratio: 0.5,
      on: true,
      none: null,
      empty: [],
      nothing: {},
      list: ["a", "b"],
      nested: {
        items: [
          { id: "x", tags: ["t"] },
          { id: "y", deep: { k: "v" } },
        ],
      },
    };
    expect(parseYamlSubset(toYaml(value))).toEqual(value);
  });
});

describe("skill folder", () => {
  it("skill folder passes the agentskills.io rules", () => {
    for (const [label, ctx] of Object.entries(contexts)) {
      const files = exportSkillFolder(ctx);
      const skill = Object.keys(files).find((path) => path.endsWith("/SKILL.md"));
      expect(skill, label).toBeDefined();
      const folder = (skill ?? "").split("/")[0] ?? "";
      expect(Object.keys(files).sort()).toEqual(
        [`${folder}/SKILL.md`, `${folder}/references/api.md`].sort(),
      );
      const meta = frontmatter(files[`${folder}/SKILL.md`] ?? "");
      expect(meta.name, label).toBe(folder);
      expect(String(meta.name)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(String(meta.name).length).toBeLessThanOrEqual(64);
      expect(typeof meta.description).toBe("string");
      expect(String(meta.description).length).toBeGreaterThan(0);
      expect(String(meta.description).length).toBeLessThanOrEqual(1024);
      expect(z.string().min(1).max(500).safeParse(meta.compatibility).success).toBe(true);
      expect(meta.required_environment_variables).toEqual([
        expect.objectContaining({ name: "DELEGATE_TOKEN" }),
      ]);
      const metadata = z
        .object({
          openclaw: z.object({
            requires: z.object({ env: z.array(z.string()), bins: z.array(z.string()) }),
            primaryEnv: z.literal("DELEGATE_TOKEN"),
          }),
          hermes: z.object({ tags: z.array(z.string()).min(1), category: z.string().min(1) }),
        })
        .parse(meta.metadata);
      expect(metadata.openclaw.requires.env).toEqual(["DELEGATE_TOKEN"]);
    }
  });

  it("names the folder after the agent slug and keeps it a valid skill name", () => {
    expect(Object.keys(exportSkillFolder(agent))).toContain("support-bot/SKILL.md");
    expect(Object.keys(exportSkillFolder(platform))).toContain("delegate/SKILL.md");
    const odd = exportSkillFolder({
      ...platform,
      agent: { ...AGENT, slug: "9-lives--bot-" },
    });
    expect(Object.keys(odd)).toContain("9-lives-bot/SKILL.md");
  });

  it("cuts a long agent description to the 1,024-character limit", () => {
    const files = exportSkillFolder({
      ...platform,
      agent: { ...AGENT, description: "word ".repeat(400) },
    });
    const meta = frontmatter(files["support-bot/SKILL.md"] ?? "");
    expect(String(meta.description).length).toBeLessThanOrEqual(1024);
  });
});

describe("token safety", () => {
  const leaky = ["dlg_", "Q2hhbmdlTWVQbGVhc2VUb2tlbg9f3a"].join("");
  const hostile: ExportContext = {
    origin: `${ORIGIN}/?token=${leaky}#${leaky}`,
    missions: MISSIONS.map((mission) => ({
      ...mission,
      description: `${mission.description} ${leaky}`,
    })),
    agent: { ...AGENT, description: `Use ${leaky} to log in.`, spec: { name: `Bot ${leaky}` } },
    tokenPlaceholder: DELEGATE_TOKEN_PLACEHOLDER,
  };

  it("never embeds a token", () => {
    for (const id of EXPORTER_IDS) {
      for (const ctx of [hostile, { ...hostile, agent: undefined }]) {
        const text = renderExport(id, ctx)
          .map((file) => file.content)
          .join("\n");
        expect(text, id).not.toContain("dlg_");
        expect(text, id).not.toContain("token=");
        expect(text, id).toContain(DELEGATE_TOKEN_PLACEHOLDER);
      }
    }
  });

  it("refuses an origin that is not http or https", () => {
    expect(() => exportAgentsMd({ ...platform, origin: "javascript:alert(1)" })).toThrow();
  });
});

describe("n8n", () => {
  it("n8n workflow has three nodes connected Webhook → HTTP Request → Wait with the recorded typeVersions", () => {
    for (const ctx of Object.values(contexts)) {
      const workflow = z
        .object({
          name: z.string().min(1),
          nodes: z
            .array(
              z.object({
                name: z.string(),
                type: z.string(),
                typeVersion: z.number(),
                position: z.tuple([z.number(), z.number()]),
                parameters: z.record(z.string(), z.unknown()),
              }),
            )
            .length(3),
          connections: z.record(
            z.string(),
            z.object({
              main: z.array(
                z.array(z.object({ node: z.string(), type: z.literal("main"), index: z.number() })),
              ),
            }),
          ),
        })
        .parse(exportN8nWorkflow(ctx));
      const [webhook, http, wait] = workflow.nodes;
      expect(webhook?.type).toBe(N8N_NODE_TYPES.webhook.type);
      expect(webhook?.typeVersion).toBe(N8N_NODE_TYPES.webhook.typeVersion);
      expect(http?.type).toBe(N8N_NODE_TYPES.httpRequest.type);
      expect(http?.typeVersion).toBe(N8N_NODE_TYPES.httpRequest.typeVersion);
      expect(wait?.type).toBe(N8N_NODE_TYPES.wait.type);
      expect(wait?.typeVersion).toBe(N8N_NODE_TYPES.wait.typeVersion);
      expect(N8N_NODE_TYPES).toEqual({
        webhook: { type: "n8n-nodes-base.webhook", typeVersion: 2.2 },
        httpRequest: { type: "n8n-nodes-base.httpRequest", typeVersion: 4.5 },
        wait: { type: "n8n-nodes-base.wait", typeVersion: 1.1 },
      });
      expect(workflow.connections[webhook?.name ?? ""]?.main[0]?.[0]?.node).toBe(http?.name);
      expect(workflow.connections[http?.name ?? ""]?.main[0]?.[0]?.node).toBe(wait?.name);
      expect(Object.keys(workflow.connections)).toHaveLength(2);
      expect(http?.parameters).toMatchObject({
        method: "POST",
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
      });
      expect(wait?.parameters).toMatchObject({ resume: "webhook", httpMethod: "POST" });
      expect(JSON.stringify(http?.parameters)).toContain("$execution.resumeUrl");
    }
  });

  it("posts to the agent's A2A endpoint, or to Autopilot without an agent", () => {
    const url = (ctx: ExportContext) =>
      z
        .object({ nodes: z.array(z.object({ parameters: z.record(z.string(), z.unknown()) })) })
        .parse(exportN8nWorkflow(ctx)).nodes[1]?.parameters.url;
    expect(url(agent)).toBe(`${ORIGIN}/a2a/support-bot`);
    expect(url(platform)).toBe(`${ORIGIN}/a2a/missions/autopilot`);
  });
});

describe("Dify", () => {
  it("dify dsl parses as YAML and has one http-request node pointing at the origin", () => {
    for (const ctx of Object.values(contexts)) {
      const dsl = z
        .object({
          version: z.string(),
          kind: z.literal("app"),
          app: z.object({ mode: z.literal("workflow"), name: z.string().min(1) }),
          workflow: z.object({
            graph: z.object({
              nodes: z.array(
                z.object({ id: z.string(), data: z.looseObject({ type: z.string() }) }),
              ),
              edges: z.array(z.object({ source: z.string(), target: z.string() })),
            }),
          }),
        })
        .parse(parseYamlSubset(exportDifyDsl(ctx)));
      expect(dsl.version).toBe("0.7.0");
      const http = dsl.workflow.graph.nodes.filter((node) => node.data.type === "http-request");
      expect(http).toHaveLength(1);
      expect(String(http[0]?.data.url)).toMatch(new RegExp(`^${ORIGIN}/api/v1/`));
      const ids = new Set(dsl.workflow.graph.nodes.map((node) => node.id));
      for (const edge of dsl.workflow.graph.edges) {
        expect(ids.has(edge.source)).toBe(true);
        expect(ids.has(edge.target)).toBe(true);
      }
    }
  });
});

const Property = z.looseObject({ title: z.string(), type: z.string() });
const Transport = z.strictObject({
  component_type: z.literal("StreamableHTTPTransport"),
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  url: z.string(),
  headers: z.record(z.string(), z.string()).nullable().optional(),
});
const OracleAgent = z.strictObject({
  component_type: z.literal("Agent"),
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  inputs: z.array(Property).nullable().optional(),
  outputs: z.array(Property).nullable().optional(),
  llm_config: z.strictObject({
    component_type: z.literal("OpenAiCompatibleConfig"),
    id: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    url: z.string(),
    model_id: z.string(),
  }),
  system_prompt: z.string().min(1),
  tools: z.array(
    z.strictObject({
      component_type: z.literal("MCPTool"),
      id: z.string(),
      name: z.string(),
      description: z.string().nullable().optional(),
      inputs: z.array(Property).nullable().optional(),
      outputs: z.array(Property).nullable().optional(),
      client_transport: z.strictObject({ $component_ref: z.string() }),
    }),
  ),
  $referenced_components: z.record(z.string(), Transport),
  agentspec_version: z.literal("25.4.1"),
});

describe("Oracle Agent Spec", () => {
  it("oracle spec parses against the recorded field list", () => {
    expect(ORACLE_AGENT_SPEC_VERSION).toBe("25.4.1");
    for (const ctx of Object.values(contexts)) {
      const spec = OracleAgent.parse(exportOracleAgentSpec(ctx));
      expect(spec.tools.length).toBeGreaterThan(0);
      for (const tool of spec.tools)
        expect(spec.$referenced_components[tool.client_transport.$component_ref]?.url).toBe(
          `${ORIGIN}/api/mcp`,
        );
      expect(new Set(spec.tools.map((tool) => tool.id)).size).toBe(spec.tools.length);
    }
    const names = OracleAgent.parse(exportOracleAgentSpec(agent)).tools.map((tool) => tool.name);
    expect(names).toContain("agent_support-bot");
  });
});

describe("MCP client snippets", () => {
  it("covers every client and points each at the MCP endpoint", () => {
    for (const ctx of Object.values(contexts)) {
      const snippets = exportMcpSnippets(ctx);
      expect(Object.keys(snippets).sort()).toEqual([...MCP_CLIENT_IDS].sort());
      for (const [id, snippet] of Object.entries(snippets)) {
        expect(snippet.content, id).toContain(`${ORIGIN}/api/mcp`);
        expect(snippet.content, id).toContain(DELEGATE_TOKEN_PLACEHOLDER);
        if (snippet.language === "json") JSON.parse(snippet.content);
        if (snippet.language === "yaml") parseYamlSubset(snippet.content);
      }
      expect(JSON.parse(snippets["claude-code"].content)).toEqual({
        mcpServers: {
          delegate: {
            type: "http",
            url: `${ORIGIN}/api/mcp`,
            headers: { Authorization: `Bearer ${DELEGATE_TOKEN_PLACEHOLDER}` },
          },
        },
      });
      expect(JSON.parse(snippets.vapi.content)).toMatchObject({
        type: "mcp",
        server: { url: `${ORIGIN}/api/mcp` },
        metadata: { protocol: "shttp" },
      });
      expect(snippets.codex.content).toContain("[mcp_servers.delegate]");
    }
  });
});

describe("golden files", () => {
  for (const id of EXPORTER_IDS)
    for (const [label, ctx] of Object.entries(contexts))
      it(`${id} (${label}) equals its golden file`, () => {
        for (const file of renderExport(id, ctx))
          golden(`${id}.${label}/${file.path}`, file.content);
      });
});
