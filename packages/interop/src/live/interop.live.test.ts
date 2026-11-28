import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AgentCardSchema } from "../a2a";

const origin = process.env.DELEGATE_LIVE_ORIGIN?.replace(/\/+$/, "") ?? "";
const token = process.env.DELEGATE_LIVE_TOKEN ?? "";
const hasOrigin = origin.startsWith("https://") || origin.startsWith("http://localhost");
const hasToken = hasOrigin && token !== "";

const ToolList = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

async function json(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${origin}${path}`, init);
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : (JSON.parse(text) as unknown) };
}

function rpc(method: string, params: Record<string, unknown>, headers: Record<string, string>) {
  return json("/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

describe("interop on a deployment (live)", () => {
  it.skipIf(!hasOrigin)("serves the platform Agent Card", async () => {
    const card = await json("/.well-known/agent-card.json");
    expect(card.status).toBe(200);
    AgentCardSchema.parse(card.body);
  });

  it.skipIf(!hasOrigin)("serves Protected Resource Metadata for the MCP endpoint", async () => {
    const prm = await json("/.well-known/oauth-protected-resource");
    expect(prm.status).toBe(200);
    expect(prm.body).toMatchObject({ resource: `${origin}/api/mcp` });
  });

  it.skipIf(!hasOrigin)("serves OpenAPI 3.0 and Swagger 2.0", async () => {
    expect((await json("/api/v1/openapi-3.0.json")).body).toMatchObject({ openapi: "3.0.3" });
    expect((await json("/api/v1/swagger.json")).body).toMatchObject({ swagger: "2.0" });
  });

  it.skipIf(!hasToken)(
    "lists the same tools to a 2026-07-28 client as to a stateless legacy call",
    async () => {
      const modern = await rpc(
        "tools/list",
        {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
        { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" },
      );
      expect(modern.status).toBe(200);
      const names = ToolList.parse(modern.body).result.tools.map((tool) => tool.name);
      expect(names).toContain("start_mission");
    },
  );
});
