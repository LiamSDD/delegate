import { randomUUID } from "node:crypto";

import { runs, withTenant } from "@delegate/db";
import { createPreviewTokens, embedOutputHash, sha256Hex } from "@delegate/studio/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type AppDatabase, createPgliteAppDatabase } from "../db";
import { appendEvent } from "../runs";
import { resolveGuest, signSession, type GuestSession } from "../session";
import { codeProjectStore } from "./code-store";
import {
  codeExportEntries,
  codePreviewPath,
  codeThread,
  handleCodeExport,
  handleCodePreviewContent,
  handleGetCodeVersion,
} from "./code-workspace";
import { STUDIO_ON, STUDIO_TEST_SECRET, studioTestDeps, studioTestRequest } from "./testing";

let app: AppDatabase;

beforeAll(async () => {
  app = await createPgliteAppDatabase();
}, 120_000);

afterAll(async () => {
  await app.close();
});

async function visitor(): Promise<GuestSession> {
  return (await resolveGuest(app, undefined, STUDIO_TEST_SECRET)).session;
}

function cookie(session: GuestSession): Record<string, string> {
  return { cookie: `delegate_session=${signSession(session, STUDIO_TEST_SECRET)}` };
}

const encode = (text: string) => new TextEncoder().encode(text);

async function builtProject(session: GuestSession) {
  const store = codeProjectStore(app, session);
  const projectId = randomUUID();
  const created = await store.createProject({
    id: projectId,
    name: "Todos",
    templateId: "vite-react",
  });
  if (!created.ok) throw new Error(created.refusal);
  const [run] = await withTenant(app.db, session.userId, (tx) =>
    tx
      .insert(runs)
      .values({
        workspaceId: session.workspaceId,
        mission: "studio-code",
        input: { mode: "create", projectId, brief: "A todo list for my team" },
      })
      .returning({ id: runs.id }),
  );
  const runId = run?.id ?? "";
  const app_ = "export function App() {\n  return <h1>Todos</h1>;\n}\n";
  const build = [
    {
      path: "index.html",
      mediaType: "text/html; charset=utf-8",
      bytes: encode(
        '<!doctype html><title>Todos</title><script defer src="./assets/app-1a.js"></script>',
      ),
    },
    {
      path: "assets/app-1a.js",
      mediaType: "text/javascript; charset=utf-8",
      bytes: encode("document.title = 'Todos';"),
    },
  ].map((file) => ({ ...file, sha256: sha256Hex(file.bytes) }));
  const buildHash = embedOutputHash(build);
  const committed = await store.commitVersion({
    id: randomUUID(),
    projectId,
    parentVersionId: null,
    runId,
    templateId: "vite-react",
    templateVersion: "1.0.0",
    files: [
      {
        path: "src/App.tsx",
        content: app_,
        sha256: sha256Hex(app_),
        bytes: app_.length,
        source: "model",
      },
    ],
    status: "verified",
    buildHash,
  });
  if (!committed.ok) throw new Error(committed.refusal);
  const stored = await store.putBuild({
    projectId,
    versionId: committed.value.id,
    buildHash,
    files: build,
  });
  if (!stored.ok) throw new Error(stored.refusal);
  return { projectId, versionId: committed.value.id, runId };
}

function frame(path: string, dest: string): Request {
  return studioTestRequest(path, { headers: { "sec-fetch-dest": dest } });
}

function segments(path: string): { token: string; rest: string[] } {
  const parts = path.replace(/^\/api\/studio\/code\/preview\//, "").split("/");
  return { token: parts[0] ?? "", rest: parts.slice(1) };
}

describe("code project preview content", () => {
  it("serves a built Vite version inside the sandboxed frame, and nothing outside it", async () => {
    const session = await visitor();
    const built = await builtProject(session);
    const deps = studioTestDeps(app);
    const { path } = codePreviewPath(
      STUDIO_TEST_SECRET,
      session,
      built.projectId,
      built.versionId,
      new Date(),
    );
    const { token, rest } = segments(path);
    const page = await handleCodePreviewContent(
      frame(path, "iframe"),
      token,
      rest,
      deps,
      STUDIO_ON,
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(page.headers.get("content-security-policy")).toContain(
      `script-src http://localhost:3000/api/studio/code/preview/${token}/assets/`,
    );
    expect(page.headers.get("set-cookie")).toBeNull();
    expect(await page.text()).toContain("<title>Todos</title>");

    const script = await handleCodePreviewContent(
      frame(`/api/studio/code/preview/${token}/assets/app-1a.js`, "script"),
      token,
      ["assets", "app-1a.js"],
      deps,
      STUDIO_ON,
    );
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("document.title");

    const topLevel = await handleCodePreviewContent(
      frame(path, "document"),
      token,
      rest,
      deps,
      STUDIO_ON,
    );
    expect(topLevel.status).toBe(403);
    const wrongDest = await handleCodePreviewContent(
      frame(`/api/studio/code/preview/${token}/assets/app-1a.js`, "iframe"),
      token,
      ["assets", "app-1a.js"],
      deps,
      STUDIO_ON,
    );
    expect(wrongDest.status).toBe(403);
  });

  it("refuses kit preview tokens, forged tokens and another workspace's version", async () => {
    const session = await visitor();
    const built = await builtProject(session);
    const deps = studioTestDeps(app);
    const kitToken = createPreviewTokens(STUDIO_TEST_SECRET).sign({
      v: 1,
      projectId: built.projectId,
      versionId: built.versionId,
      workspaceId: session.workspaceId,
      userId: session.userId,
      expiresAt: Math.floor(Date.now() / 1_000) + 600,
    });
    const kit = await handleCodePreviewContent(frame("/", "iframe"), kitToken, [], deps, STUDIO_ON);
    expect(kit.status).toBe(403);
    const stranger = await visitor();
    const { path } = codePreviewPath(
      STUDIO_TEST_SECRET,
      stranger,
      built.projectId,
      built.versionId,
      new Date(),
    );
    const { token } = segments(path);
    const foreign = await handleCodePreviewContent(
      frame(path, "iframe"),
      token,
      [],
      deps,
      STUDIO_ON,
    );
    expect(foreign.status).toBe(404);
  });
});

describe("code project versions, downloads and thread", () => {
  it("returns a version's files with their sources, only to its own workspace", async () => {
    const session = await visitor();
    const built = await builtProject(session);
    const deps = studioTestDeps(app);
    const url = `/api/studio/code/projects/${built.projectId}/versions/${built.versionId}`;
    const own = await handleGetCodeVersion(
      studioTestRequest(url, { headers: cookie(session) }),
      built.projectId,
      built.versionId,
      deps,
      STUDIO_ON,
    );
    expect(own.status).toBe(200);
    const body = (await own.json()) as { files: { path: string; source: string }[] };
    expect(body.files).toEqual([expect.objectContaining({ path: "src/App.tsx", source: "model" })]);
    const stranger = await visitor();
    const other = await handleGetCodeVersion(
      studioTestRequest(url, { headers: cookie(stranger) }),
      built.projectId,
      built.versionId,
      deps,
      STUDIO_ON,
    );
    expect(other.status).toBe(404);
  });

  it("downloads the whole runnable project: the pinned template with the version's files on top", async () => {
    const session = await visitor();
    const built = await builtProject(session);
    const deps = studioTestDeps(app);
    const response = await handleCodeExport(
      studioTestRequest(`/api/studio/code/projects/${built.projectId}/export`, {
        headers: cookie(session),
      }),
      built.projectId,
      deps,
      STUDIO_ON,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toContain("todos-v0.zip");
    const zip = new TextDecoder().decode(new Uint8Array(await response.arrayBuffer()));
    expect(zip).toContain("package.json");
    expect(zip).toContain("package-lock.json");
    expect(zip).toContain("return <h1>Todos</h1>;");
    const entries = codeExportEntries({
      archive: [
        { path: "package.json", bytes: encode("{}") },
        { path: "src/App.tsx", bytes: encode("template") },
      ],
      files: [{ path: "src/App.tsx", content: "mine", sha256: sha256Hex("mine"), bytes: 4 }],
    });
    expect(entries.map((entry) => [entry.path, new TextDecoder().decode(entry.bytes)])).toEqual([
      ["package.json", "{}"],
      ["src/App.tsx", "mine"],
    ]);
  });

  it("derives the project thread from each run's own events", async () => {
    const session = await visitor();
    const built = await builtProject(session);
    const ctx = { runId: built.runId, workspaceId: session.workspaceId, userId: session.userId };
    await appendEvent(app, ctx, { type: "step.started", stepId: "plan", payload: {} });
    await appendEvent(app, ctx, {
      type: "agent.message",
      stepId: "plan",
      agentId: "planner",
      payload: { text: "Not supported by this template: email reminders" },
    });
    await appendEvent(app, ctx, {
      type: "run.completed",
      payload: { summary: "Code version 0 is verified." },
    });
    const thread = await codeThread(app, session, built.projectId, new Date());
    expect(thread).toHaveLength(1);
    expect(thread[0]).toMatchObject({
      runId: built.runId,
      mode: "create",
      request: "A todo list for my team",
      finished: true,
      summary: "Code version 0 is verified.",
      notes: ["Not supported by this template: email reminders"],
    });
    expect(thread[0]?.steps.plan).toBe("running");
    expect(await codeThread(app, await visitor(), built.projectId, new Date())).toEqual([]);
  });
});
