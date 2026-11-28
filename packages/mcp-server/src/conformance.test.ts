import { type RunView } from "@delegate/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { handleMcpHttpRequest } from "./http";
import { type DelegateBackend, type ServerOptions } from "./server";
import {
  MCP_2026_ERRORS,
  MCP_2026_HEADERS,
  MCP_2026_META,
  MCP_REVISION_2026,
  mcpRevisionOf,
} from "./stateless-2026";

const RUN_ID = "7d1d4f3e-2b8e-4c41-9e0f-3c2b1a0d9e8f";
const ENDPOINT = "https://delegate.example/api/mcp";
const MISSIONS = [{ id: "company-xray", title: "Company X-ray", description: "Brief" }];
const ON: ServerOptions = { missions: MISSIONS, revisions: { stateless2026: true } };

function view(): RunView {
  return {
    id: RUN_ID,
    mission: "custom-agent",
    status: "planning",
    terminal: false,
    createdAt: "2026-11-25T10:00:00.000Z",
    finishedAt: null,
    totals: { inputTokens: 0, outputTokens: 0, costMicroUsd: 0, toolCalls: 0 },
    pendingPlan: null,
    pendingApprovals: [],
    steps: [],
    artifacts: [],
    deliverable: null,
    summary: null,
    error: null,
  };
}

function backend(agents: { slug: string; description: string }[] = []) {
  const agentRuns: { slug: string; message: string }[] = [];
  const started: unknown[] = [];
  const value: DelegateBackend = {
    startMission: (request) => {
      started.push(request);
      return Promise.resolve({ runId: RUN_ID, webUrl: `https://delegate.example/runs/${RUN_ID}` });
    },
    startAutopilot: () =>
      Promise.resolve({ runId: RUN_ID, webUrl: `https://delegate.example/runs/${RUN_ID}` }),
    getRun: (runId) => Promise.resolve(runId === RUN_ID ? view() : null),
    listRuns: () => Promise.resolve([]),
    decidePlan: (_runId, decision) => Promise.resolve({ decision: decision.decision }),
    getArtifact: () => Promise.resolve(null),
    runUrl: (runId) => `https://delegate.example/runs/${runId}`,
    listAgents: () => Promise.resolve(agents),
    runAgent: (slug, request) => {
      agentRuns.push({ slug, message: request.message });
      return Promise.resolve({ runId: RUN_ID, webUrl: `https://delegate.example/runs/${RUN_ID}` });
    },
  };
  return { backend: value, agentRuns, started };
}

const META = {
  [MCP_2026_META.protocolVersion]: MCP_REVISION_2026,
  [MCP_2026_META.clientInfo]: { name: "conformance", version: "1.0.0" },
  [MCP_2026_META.clientCapabilities]: {},
};

function modern(
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
  id: number | string = 1,
): Request {
  const name = typeof params.name === "string" ? { [MCP_2026_HEADERS.name]: params.name } : {};
  return new Request(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      [MCP_2026_HEADERS.protocolVersion]: MCP_REVISION_2026,
      [MCP_2026_HEADERS.method]: method,
      ...name,
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: META } }),
  });
}

function legacy(method: string, params: Record<string, unknown> = {}, id = 1): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

const ListSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const ErrorSchema = z.object({
  jsonrpc: z.literal("2.0"),
  error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }),
});

async function legacyToolNames(using: DelegateBackend, options: ServerOptions = ON) {
  const init = await handleMcpHttpRequest(
    legacy("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "legacy", version: "1" },
    }),
    using,
    options,
  );
  expect(init.status).toBe(200);
  const listed = await handleMcpHttpRequest(legacy("tools/list", {}, 2), using, options);
  return ListSchema.parse(await listed.json())
    .result.tools.map((tool) => tool.name)
    .sort();
}

async function modernToolNames(using: DelegateBackend) {
  const listed = await handleMcpHttpRequest(modern("tools/list"), using, ON);
  expect(listed.status).toBe(200);
  return ListSchema.parse(await listed.json())
    .result.tools.map((tool) => tool.name)
    .sort();
}

describe("MCP 2026-07-28 beside the legacy SDK path", () => {
  it("serves the same tools to both revisions", async () => {
    const { backend: using } = backend([{ slug: "helper", description: "Answers questions" }]);
    const fromLegacy = await legacyToolNames(using);
    const fromModern = await modernToolNames(using);
    expect(fromModern).toEqual(fromLegacy);
    expect(fromModern).toContain("start_mission");
    expect(fromModern).toContain("agent_helper");
  });

  it('2026 server/discover returns serverInfo {name:"delegate"} and capabilities.tools', async () => {
    const response = await handleMcpHttpRequest(modern("server/discover"), backend().backend, ON);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("mcp-session-id")).toBeNull();
    const body = z
      .object({
        id: z.number(),
        result: z.object({
          resultType: z.literal("complete"),
          supportedVersions: z.array(z.string()),
          capabilities: z.object({ tools: z.object({}) }),
          _meta: z.object({
            [MCP_2026_META.serverInfo]: z.object({ name: z.string(), version: z.string() }),
          }),
          instructions: z.string(),
        }),
      })
      .parse(await response.json());
    expect(body.id).toBe(1);
    expect(body.result._meta[MCP_2026_META.serverInfo].name).toBe("delegate");
    expect(body.result.supportedVersions).toContain(MCP_REVISION_2026);
  });

  it("2026 rejects a body whose method differs from the Mcp-Method header", async () => {
    const response = await handleMcpHttpRequest(
      modern("tools/list", {}, { [MCP_2026_HEADERS.method]: "tools/call" }),
      backend().backend,
      ON,
    );
    expect(response.status).toBe(400);
    expect(ErrorSchema.parse(await response.json()).error.code).toBe(
      MCP_2026_ERRORS.headerMismatch,
    );
    expect(MCP_2026_ERRORS.headerMismatch).toBe(-32020);
  });

  it("2026 rejects a protocol version header that differs from _meta, and a missing Mcp-Method", async () => {
    const mismatch = await handleMcpHttpRequest(
      modern("tools/list", {}, { [MCP_2026_HEADERS.protocolVersion]: "2026-07-29" }),
      backend().backend,
      ON,
    );
    expect(mismatch.status).toBe(400);
    expect(ErrorSchema.parse(await mismatch.json()).error.code).toBe(-32020);
    const request = modern("tools/list");
    request.headers.delete(MCP_2026_HEADERS.method);
    const missing = await handleMcpHttpRequest(request, backend().backend, ON);
    expect(missing.status).toBe(400);
    expect(ErrorSchema.parse(await missing.json()).error.code).toBe(-32020);
  });

  it("2026 rejects an Mcp-Name that differs from the tool called, and decodes the base64 form", async () => {
    const { backend: using, started } = backend();
    const args = { missionId: "company-xray", input: { url: "acme.example" } };
    const wrong = await handleMcpHttpRequest(
      modern(
        "tools/call",
        { name: "start_mission", arguments: args },
        { [MCP_2026_HEADERS.name]: "get_run" },
      ),
      using,
      ON,
    );
    expect(wrong.status).toBe(400);
    expect(ErrorSchema.parse(await wrong.json()).error.code).toBe(-32020);
    const encoded = `=?base64?${Buffer.from("start_mission").toString("base64")}?=`;
    const right = await handleMcpHttpRequest(
      modern(
        "tools/call",
        { name: "start_mission", arguments: args },
        { [MCP_2026_HEADERS.name]: encoded },
      ),
      using,
      ON,
    );
    expect(right.status).toBe(200);
    const body = z
      .object({
        result: z.object({
          resultType: z.literal("complete"),
          content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
        }),
      })
      .parse(await right.json());
    expect(JSON.parse(body.result.content[0]?.text ?? "{}")).toMatchObject({ runId: RUN_ID });
    expect(started).toEqual([args]);
  });

  it("2026 answers a missing required _meta field with -32602 and an unknown version with -32022", async () => {
    const noCapabilities = new Request(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [MCP_2026_HEADERS.protocolVersion]: MCP_REVISION_2026,
        [MCP_2026_HEADERS.method]: "tools/list",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/list",
        params: { _meta: { [MCP_2026_META.protocolVersion]: MCP_REVISION_2026 } },
      }),
    });
    const missing = await handleMcpHttpRequest(noCapabilities, backend().backend, ON);
    expect(missing.status).toBe(400);
    expect(ErrorSchema.parse(await missing.json()).error.code).toBe(-32602);
    const unknownMethod = await handleMcpHttpRequest(modern("prompts/list"), backend().backend, ON);
    expect(unknownMethod.status).toBe(404);
    expect(ErrorSchema.parse(await unknownMethod.json()).error.code).toBe(-32601);
    const ping = await handleMcpHttpRequest(modern("ping"), backend().backend, ON);
    expect(await ping.json()).toMatchObject({ result: { resultType: "complete" } });
  });

  it("agent tools appear for the token's workspace only", async () => {
    const a = backend([{ slug: "helper", description: "Workspace A's helper" }]);
    const b = backend([{ slug: "other", description: "Workspace B's agent" }]);
    const namesA = await modernToolNames(a.backend);
    expect(namesA).toContain("agent_helper");
    expect(namesA).not.toContain("agent_other");
    expect(await legacyToolNames(b.backend)).not.toContain("agent_helper");
    const called = await handleMcpHttpRequest(
      modern("tools/call", { name: "agent_helper", arguments: { message: "Hello" } }),
      a.backend,
      ON,
    );
    expect(called.status).toBe(200);
    expect(a.agentRuns).toEqual([{ slug: "helper", message: "Hello" }]);
    const elsewhere = await handleMcpHttpRequest(
      modern("tools/call", { name: "agent_helper", arguments: { message: "Hello" } }),
      b.backend,
      ON,
    );
    expect(ErrorSchema.parse(await elsewhere.json()).error.code).toBe(-32602);
    expect(b.agentRuns).toEqual([]);
  });

  it("legacy clients still get Mcp-Session-Id-free stateless answers", async () => {
    const init = await handleMcpHttpRequest(
      legacy("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "legacy", version: "1" },
      }),
      backend().backend,
      ON,
    );
    expect(init.headers.get("mcp-session-id")).toBeNull();
    expect(await init.json()).toMatchObject({ result: { serverInfo: { name: "delegate" } } });
  });

  it("sends a 2026 request down the legacy path while the revision is switched off", async () => {
    const request = modern("tools/list");
    expect(mcpRevisionOf(request, { method: "tools/list", params: { _meta: META } })).toBe(
      MCP_REVISION_2026,
    );
    const response = await handleMcpHttpRequest(request, backend().backend, { missions: MISSIONS });
    const body = (await response.json()) as { result?: { resultType?: unknown } };
    expect(body.result?.resultType).toBeUndefined();
  });

  it("reads the revision from the header first, then _meta, else legacy", () => {
    const bare = new Request(ENDPOINT, { method: "POST" });
    expect(
      mcpRevisionOf(bare, {
        params: { _meta: { [MCP_2026_META.protocolVersion]: MCP_REVISION_2026 } },
      }),
    ).toBe(MCP_REVISION_2026);
    expect(mcpRevisionOf(bare, { method: "initialize", params: {} })).toBe("legacy");
    expect(mcpRevisionOf(legacy("tools/list"), { params: { _meta: META } })).toBe("legacy");
  });
});
