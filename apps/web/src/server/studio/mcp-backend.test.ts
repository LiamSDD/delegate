import { createHash, randomUUID } from "node:crypto";

import { createDbStudioStore, runs, withTenant } from "@delegate/db";
import { createEmbedFileCollector } from "@delegate/runtime";
import { EMBED_COPY } from "@delegate/studio";
import { createFakeCompiler, createFakeEmbedScanner } from "@delegate/studio/testing";

import { STUDIO_TOOL_NAMES } from "@delegate/mcp-server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createApiToken } from "../api-tokens";
import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { handleMcp } from "../mcp-endpoint";
import type { MissionRunner } from "../mission-runner";
import { appendEvent } from "../runs";
import { resolveGuest } from "../session";
import { codeProjectStore } from "./code-store";
import { studioMissionDeps } from "./deps";
import { embedApprovalDesk, embedStore } from "./embed-store";
import { studioMcpBackend } from "./mcp-backend";
import { studioPublicOrigin } from "./public-origin";
import { compileVersion, studioParts } from "./projects-api";
import {
  STUDIO_OFF,
  STUDIO_ON,
  STUDIO_TEST_ORIGIN,
  STUDIO_TEST_SECRET,
  studioTestDeps,
} from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
});

afterAll(async () => {
  await app.close();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const completes: MissionRunner = () => Promise.resolve({ status: "completed" });

function deps() {
  return studioTestDeps(app, completes, {
    studio: (target, ctx) => studioMissionDeps(target, ctx, STUDIO_ON),
  });
}

async function tokenSession() {
  const { session } = await resolveGuest(app, undefined, STUDIO_TEST_SECRET);
  const { token, listing } = await createApiToken(app, session, "studio-test");
  return { session: { ...session, tokenId: listing.id }, token };
}

let rpcId = 0;

function rpc(method: string, params: unknown, token: string): Request {
  rpcId += 1;
  return new Request(`${STUDIO_TEST_ORIGIN}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
  });
}

const ToolResponse = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

const ToolList = z.object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) });

async function toolNames(token: string, wired: ReturnType<typeof deps>): Promise<string[]> {
  const response = await handleMcp(rpc("tools/list", {}, token), wired);
  return ToolList.parse(await response.json()).result.tools.map((tool) => tool.name);
}

async function callTool(
  token: string,
  wired: ReturnType<typeof deps>,
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; json: () => unknown; text: string }> {
  const response = await handleMcp(rpc("tools/call", { name, arguments: args }, token), wired);
  const body = ToolResponse.parse(await response.json());
  const text = body.result.content[0]?.text ?? "";
  return { isError: body.result.isError === true, text, json: () => JSON.parse(text) as unknown };
}

describe("the Studio MCP backend", () => {
  it("offers no Studio tools while Studio is off, and none for a cookie session", async () => {
    const { session, token } = await tokenSession();
    const wired = deps();
    const context = { app, session, deps: wired, origin: STUDIO_TEST_ORIGIN, ip: "203.0.113.5" };
    expect(studioMcpBackend({ ...context, env: STUDIO_OFF })).toBeUndefined();
    const { tokenId: _token, ...cookie } = session;
    expect(studioMcpBackend({ ...context, session: cookie, env: STUDIO_ON })).toBeUndefined();
    vi.stubEnv("DELEGATE_STUDIO", "0");
    const names = await toolNames(token, wired);
    expect(names).toContain("wait_for_run");
    for (const name of STUDIO_TOOL_NAMES) expect(names).not.toContain(name);
  });

  it("builds through the same create flow, follows the run and returns files whose hashes match the manifest", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "1");
    vi.stubEnv("NODE_ENV", "development");
    const { session, token } = await tokenSession();
    const wired = deps();
    const names = await toolNames(token, wired);
    for (const name of STUDIO_TOOL_NAMES) expect(names).toContain(name);

    const built = await callTool(token, wired, "studio_build", {
      brief: "A dashboard of my dog walks",
      csv: { name: "walks.csv", text: "Day,Walks\nMon,4\nTue,6\n" },
    });
    expect(built.isError).toBe(false);
    const started = z
      .object({ projectId: z.uuid(), runId: z.uuid(), studioUrl: z.string(), runUrl: z.string() })
      .parse(built.json());
    expect(started.studioUrl).toBe(`${STUDIO_TEST_ORIGIN}/studio/${started.projectId}`);

    for (const task of wired.tasks.splice(0)) await task();
    const waited = await callTool(token, wired, "wait_for_run", {
      runId: started.runId,
      timeoutSeconds: 1,
    });
    expect(waited.isError).toBe(false);
    expect(waited.text).toContain(started.runId);

    const got = await callTool(token, wired, "studio_get", { projectId: started.projectId });
    expect(got.json()).toMatchObject({
      project: { id: started.projectId },
      head: { number: 0, status: "scaffold" },
    });

    const files = await callTool(token, wired, "studio_files", { projectId: started.projectId });
    const view = z
      .object({
        versionId: z.uuid(),
        outputHash: z.string(),
        files: z.array(z.object({ path: z.string(), sha256: z.string(), content: z.string() })),
      })
      .parse(files.json());
    const parts = await studioParts(app, session, wired);
    const version = await parts?.store.getVersion(started.projectId, view.versionId);
    if (parts === undefined || version === null || version === undefined)
      throw new Error("expected the version");
    const { compiled } = await compileVersion(parts, version, "export");
    if (!compiled.ok) throw new Error("expected the version to compile");
    expect(view.outputHash).toBe(compiled.manifest.outputHash);
    expect(view.files.map((file) => [file.path, file.sha256])).toEqual(
      compiled.manifest.files.map((file) => [file.path, file.sha256]),
    );
    for (const file of view.files)
      expect(createHash("sha256").update(file.content).digest("hex"), file.path).toBe(file.sha256);

    await appendEvent(
      app,
      { runId: started.runId, workspaceId: session.workspaceId, userId: session.userId },
      { type: "run.failed", payload: { error: { code: "test", message: "stopped" } } },
    ).catch(() => undefined);
    const changed = await callTool(token, wired, "studio_change", {
      projectId: started.projectId,
      request: "Add a section about prices",
    });
    expect(changed.isError).toBe(false);
    expect(changed.json()).toMatchObject({ projectId: started.projectId });
  });

  it("does not show another workspace's project to a token", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "1");
    vi.stubEnv("NODE_ENV", "development");
    const owner = await tokenSession();
    const stranger = await tokenSession();
    const wired = deps();
    const context = { app, deps: wired, origin: STUDIO_TEST_ORIGIN, ip: "203.0.113.6" };
    const mine = studioMcpBackend({ ...context, session: owner.session });
    const theirs = studioMcpBackend({ ...context, session: stranger.session });
    const started = await mine?.build({ brief: "A landing page for my bakery" });
    if (started === undefined) throw new Error("expected a build");
    expect(await theirs?.getProject(started.projectId)).toBeNull();
    expect(await theirs?.getFiles(started.projectId)).toBeNull();
    await expect(theirs?.change({ projectId: started.projectId, request: "Blue" })).rejects.toThrow(
      /No Studio project/,
    );
  });
});

describe("studio_embed through the MCP backend", () => {
  const EMBED_ENV = { ...STUDIO_ON, STUDIO_PUBLIC_ORIGIN: "http://127.0.0.1:3100" };

  function embedDeps() {
    return studioTestDeps(app, completes, {
      studio: (target, ctx) => studioMissionDeps(target, ctx, STUDIO_ON),
      studioEmbed: (target, ctx) => {
        const scoped = { userId: ctx.userId, workspaceId: ctx.workspaceId };
        return Promise.resolve({
          origin: studioPublicOrigin(STUDIO_TEST_ORIGIN, EMBED_ENV),
          embeds: embedStore(target, scoped),
          scanner: createFakeEmbedScanner(),
          files: createEmbedFileCollector({
            studio: createDbStudioStore(target.db, scoped),
            compiler: createFakeCompiler(),
          }),
          approvals: embedApprovalDesk(target, ctx),
        });
      },
    });
  }

  it("is offered only while embeds are switched on", async () => {
    const { session } = await tokenSession();
    const context = {
      app,
      session,
      deps: embedDeps(),
      origin: STUDIO_TEST_ORIGIN,
      ip: "203.0.113.8",
    };
    expect(studioMcpBackend({ ...context, env: EMBED_ENV })?.embed).toBeTypeOf("function");
    const kitOnly = studioMcpBackend({
      ...context,
      env: {
        NODE_ENV: "production",
        DELEGATE_STUDIO: "0",
        STUDIO_PUBLIC_ORIGIN: "https://embed.example",
      },
    });
    expect(kitOnly?.embed).toBeUndefined();
  });

  async function codeProject(
    session: { userId: string; workspaceId: string },
    templateId: "vite-react" | "next-app",
  ) {
    const store = codeProjectStore(app, session);
    const projectId = randomUUID();
    const created = await store.createProject({ id: projectId, name: "Todos", templateId });
    if (!created.ok) throw new Error(created.refusal);
    const [run] = await withTenant(app.db, session.userId, (tx) =>
      tx
        .insert(runs)
        .values({ workspaceId: session.workspaceId, mission: "studio-code", input: {} })
        .returning({ id: runs.id }),
    );
    const content = "export const x = 1;\n";
    const committed = await store.commitVersion({
      id: randomUUID(),
      projectId,
      parentVersionId: null,
      runId: run?.id ?? "",
      templateId,
      templateVersion: "1.0.0",
      files: [
        {
          path: "src/x.ts",
          content,
          sha256: createHash("sha256").update(content).digest("hex"),
          bytes: content.length,
          source: "model",
        },
      ],
      status: "verified",
      buildHash: "b".repeat(64),
    });
    if (!committed.ok) throw new Error(committed.refusal);
    return { projectId, versionId: committed.value.id };
  }

  it("finds a code project like REST v1: pins a Vite head, refuses a server build without a deployment", async () => {
    const { session } = await tokenSession();
    const backend = studioMcpBackend({
      app,
      session,
      deps: embedDeps(),
      origin: STUDIO_TEST_ORIGIN,
      ip: "203.0.113.10",
      env: EMBED_ENV,
      resolveDns: () => Promise.resolve(["93.184.216.34"]),
    });
    if (backend?.embed === undefined) throw new Error("expected the embed method");
    const vite = await codeProject(session, "vite-react");
    const created = await backend.embed({
      projectId: vite.projectId,
      origins: ["https://shop.example.com"],
    });
    expect(created).toMatchObject({
      kind: "static",
      status: "pending",
      studioUrl: `${STUDIO_TEST_ORIGIN}/studio/${vite.projectId}`,
    });
    const stored = await embedStore(app, session).get(created.embedId);
    expect(stored?.versionId).toBe(vite.versionId);
    const stranger = await tokenSession();
    const other = studioMcpBackend({
      app,
      session: stranger.session,
      deps: embedDeps(),
      origin: STUDIO_TEST_ORIGIN,
      ip: "203.0.113.11",
      env: EMBED_ENV,
      resolveDns: () => Promise.resolve(["93.184.216.34"]),
    });
    if (other?.embed === undefined) throw new Error("expected the embed method");
    await expect(
      other.embed({ projectId: vite.projectId, origins: ["https://shop.example.com"] }),
    ).rejects.toThrow(/No Studio project with that id/);
    const server = await codeProject(stranger.session, "next-app");
    await expect(
      other.embed({ projectId: server.projectId, origins: ["https://shop.example.com"] }),
    ).rejects.toThrow(EMBED_COPY.staticOnly);
    const framed = await other.embed({
      projectId: server.projectId,
      origins: ["https://shop.example.com"],
      deploymentUrl: "https://app.example.com",
    });
    expect(framed).toMatchObject({ kind: "deployment", status: "active" });
  });

  it("refuses a scaffold head and frames a confirmed public deployment", async () => {
    const { session } = await tokenSession();
    const wired = embedDeps();
    const backend = studioMcpBackend({
      app,
      session,
      deps: wired,
      origin: STUDIO_TEST_ORIGIN,
      ip: "203.0.113.9",
      env: EMBED_ENV,
      resolveDns: (host) =>
        Promise.resolve(host === "app.example.com" ? ["93.184.216.34"] : ["10.0.0.1"]),
    });
    if (backend?.embed === undefined) throw new Error("expected the embed method");
    const started = await backend.build({ brief: "A landing page for my bakery" });
    await expect(
      backend.embed({ projectId: started.projectId, origins: ["https://shop.example.com"] }),
    ).rejects.toThrow(/no finished version/);
    await expect(
      backend.embed({
        projectId: started.projectId,
        origins: ["https://shop.example.com"],
        deploymentUrl: "https://internal.example.com",
      }),
    ).rejects.toThrow(/private/);
    const created = await backend.embed({
      projectId: started.projectId,
      origins: ["HTTPS://Shop.Example.com/"],
      deploymentUrl: "https://app.example.com",
    });
    expect(created).toMatchObject({
      kind: "deployment",
      status: "active",
      origins: ["https://shop.example.com"],
      studioUrl: `${STUDIO_TEST_ORIGIN}/studio/${started.projectId}`,
    });
    expect(created.snippet).toBe(
      `<script src="http://127.0.0.1:3100/embed.js" data-embed="${created.embedId}" async></script>`,
    );
  });
});
