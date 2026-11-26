import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createDelegateMcpServer, type DelegateBackend } from "../server";
import { STUDIO_TOOL_NAMES, type StudioBackend } from "./studio";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const VERSION = "33333333-3333-4333-8333-333333333333";

const core: DelegateBackend = {
  startMission: () => Promise.reject(new Error("unused")),
  startAutopilot: () => Promise.reject(new Error("unused")),
  getRun: () => Promise.resolve(null),
  listRuns: () => Promise.resolve([]),
  decidePlan: () => Promise.reject(new Error("unused")),
  getArtifact: () => Promise.resolve(null),
  runUrl: (runId) => `https://delegate.example/runs/${runId}`,
};

function studioBackend(fileChars = 40) {
  const calls: unknown[] = [];
  const started = {
    projectId: PROJECT,
    runId: RUN,
    studioUrl: `https://delegate.example/studio/${PROJECT}`,
    runUrl: `https://delegate.example/runs/${RUN}`,
  };
  const studio: StudioBackend = {
    build: (request) => {
      calls.push(["build", request]);
      return Promise.resolve(started);
    },
    change: (request) => {
      calls.push(["change", request]);
      return Promise.resolve(started);
    },
    getProject: (projectId) =>
      Promise.resolve(
        projectId === PROJECT
          ? {
              project: {
                id: PROJECT,
                workspaceId: "44444444-4444-4444-8444-444444444444",
                name: "Paws of Leeds",
                archetype: "landing",
                status: "active",
                headVersionId: null,
                activeRunId: RUN,
                versions: 0,
                createdAt: "2026-11-25T10:00:00.000Z",
                updatedAt: "2026-11-25T10:00:00.000Z",
                expiresAt: "2026-12-02T10:00:00.000Z",
              },
              head: null,
              versions: [],
              activeRunId: RUN,
              studioUrl: started.studioUrl,
            }
          : null,
      ),
    getFiles: (projectId) =>
      Promise.resolve(
        projectId === PROJECT
          ? {
              projectId: PROJECT,
              versionId: VERSION,
              outputHash: "a".repeat(64),
              status: "checked",
              mode: "mixed",
              checks: { passed: 9, failed: 0, warned: 0, skipped: 0 },
              files: [
                {
                  path: "index.html",
                  mediaType: "text/html; charset=utf-8",
                  sha256: "b".repeat(64),
                  bytes: fileChars,
                  content: "x".repeat(fileChars),
                },
              ],
            }
          : null,
      ),
  };
  return { studio, calls };
}

async function connected(backend: DelegateBackend) {
  const server = createDelegateMcpServer(backend, { missions: [] });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

const Result = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
});

function body(result: unknown): { isError: boolean; text: string } {
  const parsed = Result.parse(result);
  return { isError: parsed.isError === true, text: parsed.content[0]?.text ?? "" };
}

describe("studio MCP tools", () => {
  it("are absent until the backend offers Studio, so the flag keeps them hidden", async () => {
    const client = await connected(core);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of STUDIO_TOOL_NAMES) expect(names).not.toContain(name);
  });

  it("are listed, and build and change start runs through the backend", async () => {
    const { studio, calls } = studioBackend();
    const client = await connected({ ...core, studio });
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of STUDIO_TOOL_NAMES) expect(names).toContain(name);

    const built = body(
      await client.callTool({ name: "studio_build", arguments: { brief: "A habit tracker" } }),
    );
    expect(JSON.parse(built.text)).toMatchObject({ projectId: PROJECT, runId: RUN });
    await client.callTool({
      name: "studio_change",
      arguments: { projectId: PROJECT, request: "Make it warmer" },
    });
    const csv = { name: "Walks", text: "day,walks\nMon,4\n" };
    await client.callTool({
      name: "studio_build",
      arguments: { brief: "A dashboard for this CSV", csv },
    });
    const oversized = await client.callTool({
      name: "studio_build",
      arguments: { brief: "A dashboard", csv: { name: "Big", text: "x".repeat(262_145) } },
    });
    expect(oversized.isError).toBe(true);
    expect(calls).toEqual([
      ["build", { brief: "A habit tracker" }],
      ["change", { projectId: PROJECT, request: "Make it warmer" }],
      ["build", { brief: "A dashboard for this CSV", csv }],
    ]);
  });

  it("returns files with hashes, and only the listing when they are too large", async () => {
    const small = await connected({ ...core, studio: studioBackend().studio });
    const files = body(
      await small.callTool({ name: "studio_files", arguments: { projectId: PROJECT } }),
    );
    expect(JSON.parse(files.text)).toMatchObject({
      versionId: VERSION,
      files: [{ path: "index.html", content: "x".repeat(40) }],
    });

    const large = await connected({ ...core, studio: studioBackend(250_000).studio });
    const listing = body(
      await large.callTool({ name: "studio_files", arguments: { projectId: PROJECT } }),
    );
    const parsed = z
      .object({ note: z.string(), files: z.array(z.record(z.string(), z.unknown())) })
      .parse(JSON.parse(listing.text));
    expect(parsed.files[0]).not.toHaveProperty("content");
    expect(parsed.files[0]).toHaveProperty("sha256");
  });

  it("reports unknown projects as tool errors and rejects invalid input", async () => {
    const client = await connected({ ...core, studio: studioBackend().studio });
    const missing = body(
      await client.callTool({
        name: "studio_get",
        arguments: { projectId: "55555555-5555-4555-8555-555555555555" },
      }),
    );
    expect(missing.isError).toBe(true);
    const invalid = body(
      await client.callTool({ name: "studio_build", arguments: { brief: "x" } }),
    );
    expect(invalid.isError).toBe(true);
  });
});
