import { STUDIO_CODE_COPY } from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { CodeWorkspace } from "@/lib/studio-code/client";
import type { CodeThreadEntry } from "@/lib/studio-code/thread";
import { latestChecks, turnStatus, turnSummary } from "@/lib/studio-code/thread-view";

import { CODE_PANEL_COPY, CodeChecksView, CodeFilesView, CodePreviewStage } from "./code-panels";
import { CodeTurn } from "./code-thread";
import { CodeWorkbench } from "./code-workbench";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  usePathname: () => "/studio/11111111-1111-4111-8111-111111111111",
}));

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "44444444-4444-4444-8444-444444444444";
const RUN = "66666666-6666-4666-8666-666666666666";
const WORKSPACE = "77777777-7777-4777-8777-777777777777";
const HASH = "a".repeat(64);

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
}

function entry(overrides: Partial<CodeThreadEntry> = {}): CodeThreadEntry {
  return {
    runId: RUN,
    mode: "create",
    request: "A todo list for my team",
    createdAt: "2026-11-29T10:00:00.000Z",
    finished: true,
    steps: { plan: "done", write: "done", verify: "done", fix: "done", finalise: "done" },
    files: [
      { path: "src/App.tsx", source: "model" },
      { path: "src/todos.test.ts", source: "default" },
    ],
    checks: {
      status: "passed",
      round: 0,
      steps: [
        { step: "install", exitCode: 0, durationMs: 7_000, timedOut: false, outputTail: "" },
        { step: "test", exitCode: 0, durationMs: 1_000, timedOut: false, outputTail: "" },
      ],
      diagnostics: [],
    },
    jobs: 1,
    cpuMsCharged: 16_000,
    version: {
      projectId: PROJECT,
      versionId: VERSION,
      number: 1,
      parentVersionId: null,
      templateId: "vite-react",
      templateVersion: "1.0.0",
      sourceHash: HASH,
      status: "partial",
      buildHash: HASH,
      files: { total: 4, template: 2, model: 1, default: 1, user: 0 },
    },
    notes: [],
    failure: null,
    summary: "Code version 1 is partial.",
    serverPreview: null,
    ...overrides,
  };
}

const USAGE = {
  tier: "guest" as const,
  usedMs: 16_000,
  limitMs: 240_000,
  studioUsedMs: 16_000,
  studioLimitMs: 10_800_000,
  resetsAt: "2026-11-30T00:00:00.000Z",
};

function workspace(overrides: Partial<CodeWorkspace> = {}): CodeWorkspace {
  return {
    project: {
      id: PROJECT,
      workspaceId: WORKSPACE,
      name: "Todos",
      templateId: "vite-react",
      headVersionId: VERSION,
      activeRunId: null,
      expiresAt: null,
      createdAt: "2026-11-29T10:00:00.000Z",
    },
    head: null,
    versions: [],
    thread: [entry()],
    preview: {
      versionId: VERSION,
      path: "/api/studio/code/preview/v1.token/index.html",
      expiresAt: "2026-11-29T10:15:00.000Z",
    },
    template: { id: "vite-react", version: "1.0.0", output: "static" },
    tier: "guest",
    quota: null,
    usage: USAGE,
    ...overrides,
  };
}

describe("the code project thread", () => {
  it("shows the request, every step and which files are code stubs", () => {
    const html = markup(<CodeTurn entry={entry()} now={Date.parse("2026-11-29T10:05:00Z")} />);
    expect(html).toContain("A todo list for my team");
    expect(html).toContain("Built v1 · 4 files · 1 stub written by code");
    expect(html).toContain("Install, type-check, build and test");
    expect(html).toContain("src/todos.test.ts");
    expect(html).toContain("Some files are code stubs");
    expect(html).toContain(`href="/runs/${RUN}"`);
  });

  it("calls a stopped build stopped, not a failure", () => {
    const stopped = entry({
      version: null,
      failure: { code: "cancelled", message: "cancelled by user" },
    });
    const html = markup(<CodeTurn entry={stopped} now={Date.now()} />);
    expect(html).toContain("You stopped this build.");
    expect(html).not.toContain('role="alert"');
    expect(turnStatus(stopped)).toBe("failed");
  });

  it("summarises a running build by its current step", () => {
    const running = entry({
      finished: false,
      version: null,
      steps: {
        plan: "done",
        write: "running",
        verify: "waiting",
        fix: "waiting",
        finalise: "waiting",
      },
    });
    expect(turnSummary(running)).toBe("Writing files · 2 so far");
    expect(turnStatus(running)).toBe("running");
  });

  it("finds the checks of the selected version, or the latest ones", () => {
    const older = entry({ runId: "88888888-8888-4888-8888-888888888888" });
    const newer = entry({ version: null, checks: null });
    expect(latestChecks([older, newer], VERSION)?.runId).toBe(older.runId);
    expect(latestChecks([older, newer], null)?.runId).toBe(older.runId);
    expect(latestChecks([newer], null)).toBeNull();
  });
});

describe("the code project panels", () => {
  it("frames a built Vite version in the sandboxed preview", () => {
    const html = markup(
      <CodePreviewStage
        workspace={workspace()}
        latest={entry()}
        selectedNumber={1}
        width="desktop"
        reloadKey={0}
        building={false}
        onDownload={() => undefined}
      />,
    );
    expect(html).toContain('src="/api/studio/code/preview/v1.token/index.html"');
    expect(html).toContain('sandbox="allow-scripts"');
  });

  it("tells a server app how to run it instead of showing an empty frame", () => {
    const html = markup(
      <CodePreviewStage
        workspace={workspace({
          preview: null,
          template: { id: "next-fullstack", version: "1.0.0", output: "server" },
        })}
        latest={entry()}
        selectedNumber={1}
        width="desktop"
        reloadKey={0}
        building={false}
        onDownload={() => undefined}
      />,
    );
    expect(html).toContain("This app runs on a server");
    expect(html).toContain("npm start");
    expect(html).not.toContain("<iframe");
  });

  it("says when a Vite version has nothing to preview", () => {
    const html = markup(
      <CodePreviewStage
        workspace={workspace({ preview: null })}
        latest={null}
        selectedNumber={0}
        width="desktop"
        reloadKey={0}
        building={false}
        onDownload={() => undefined}
      />,
    );
    expect(html).toContain(CODE_PANEL_COPY.previewEmpty);
  });

  it("lists files by folder and shows the chosen file with line numbers and its source", () => {
    const content = "export function App() {\n  return null;\n}\n";
    const html = markup(
      <CodeFilesView
        files={[
          {
            path: "src/App.tsx",
            content,
            sha256: HASH,
            bytes: content.length,
            source: "default",
          },
          {
            path: "index.html",
            content: "<div></div>\n",
            sha256: HASH,
            bytes: 12,
            source: "template",
          },
        ]}
        loading={false}
        error={null}
      />,
    );
    expect(html).toContain("src/");
    expect(html).toContain("Stub written by code");
    expect(html).toContain("return null;");
    expect(html).toContain(">3<");
  });

  it("reports the sandbox steps and says when stubs keep a version partial", () => {
    const html = markup(<CodeChecksView entry={entry()} usage={USAGE} />);
    expect(html).toContain("Version 1");
    expect(html).toContain("install");
    expect(html).toContain(STUDIO_CODE_COPY.stubbed);
    expect(markup(<CodeChecksView entry={null} usage={null} />)).toContain(
      CODE_PANEL_COPY.noChecks,
    );
  });
});

describe("the code project page", () => {
  it("starts as a skeleton shaped like the editor while the project loads", () => {
    const html = markup(
      <CodeWorkbench
        page={{
          project: workspace().project,
          head: null,
          embed: { kind: "static", versionId: null },
        }}
        features={{
          embeds: true,
          hosting: false,
          hostedApps: false,
          data: true,
          users: true,
          storage: true,
          integrations: true,
          settings: true,
        }}
      />,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading the project");
  });
});
