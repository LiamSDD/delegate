import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { CodeProjectPage } from "@/server/studio/code-project-page";

import { DATABASE_COPY } from "../studio/database-panel";
import { EMBED_PANEL_COPY } from "../studio/embed-panel";
import { CODE_PROJECT_COPY, CodeProjectView } from "./code-project-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

const PROJECT = "11111111-1111-4111-8111-111111111111";
const VERSION = "44444444-4444-4444-8444-444444444444";
const RUN = "66666666-6666-4666-8666-666666666666";

function page(overrides: Partial<CodeProjectPage> = {}): CodeProjectPage {
  return {
    project: {
      id: PROJECT,
      workspaceId: "77777777-7777-4777-8777-777777777777",
      name: "Todos",
      templateId: "vite-react",
      headVersionId: VERSION,
      activeRunId: null,
      expiresAt: null,
      createdAt: "2026-11-28T10:00:00.000Z",
    },
    head: { id: VERSION, number: 2, status: "verified", buildHash: "b".repeat(64) },
    embed: { kind: "static", versionId: VERSION },
    ...overrides,
  };
}

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
}

describe("the code project view", () => {
  it("names the project and offers a static embed of its Vite build", () => {
    const html = markup(<CodeProjectView page={page()} embeds />);
    expect(html).toContain("Todos");
    expect(html).toContain("Vite and React");
    expect(html).toContain(EMBED_PANEL_COPY.title);
    expect(html).toContain(EMBED_PANEL_COPY.intro);
    expect(html).not.toContain(EMBED_PANEL_COPY.deploymentLabel);
    expect(html).not.toContain(EMBED_PANEL_COPY.noVersion);
  });

  it("asks a server build for its own deployment's address", () => {
    const server = page({
      project: { ...page().project, templateId: "next-app" },
      embed: { kind: "deployment", versionId: VERSION },
    });
    const html = markup(<CodeProjectView page={server} embeds />);
    expect(html).toContain("Next.js");
    expect(html).toContain(EMBED_PANEL_COPY.deploymentIntro);
    expect(html).toContain(EMBED_PANEL_COPY.deploymentLabel);
  });

  it("says when there is no build to embed yet and links to the build that is running", () => {
    const building = page({
      project: { ...page().project, headVersionId: null, activeRunId: RUN },
      head: null,
      embed: { kind: "static", versionId: null },
    });
    const html = markup(<CodeProjectView page={building} embeds />);
    expect(html).toContain(CODE_PROJECT_COPY.noVersion);
    expect(html).toContain(`href="/runs/${RUN}"`);
    expect(html).toContain(EMBED_PANEL_COPY.noVersion);
  });

  it("puts the project database first, then integrations and the embed, as tabs", () => {
    const html = markup(<CodeProjectView page={page()} embeds data integrations />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain(CODE_PROJECT_COPY.database);
    expect(html).toContain(CODE_PROJECT_COPY.integrations);
    expect(html).toContain(EMBED_PANEL_COPY.title);
    expect(html).toContain(CODE_PROJECT_COPY.databaseIntro);
    expect(html).toContain(DATABASE_COPY.loading);
    expect(html).not.toContain(EMBED_PANEL_COPY.intro);
    expect(html.indexOf(CODE_PROJECT_COPY.database)).toBeLessThan(
      html.indexOf(CODE_PROJECT_COPY.integrations),
    );
  });

  it("adds users and storage after the database when they are switched on", () => {
    const html = markup(<CodeProjectView page={page()} embeds data users storage integrations />);
    const database = html.indexOf(`>${CODE_PROJECT_COPY.database}<`);
    const users = html.indexOf(`>${CODE_PROJECT_COPY.users}<`);
    const storage = html.indexOf(`>${CODE_PROJECT_COPY.storage}<`);
    const integrations = html.indexOf(`>${CODE_PROJECT_COPY.integrations}<`);
    expect(database).toBeGreaterThan(-1);
    expect(users).toBeGreaterThan(database);
    expect(storage).toBeGreaterThan(users);
    expect(integrations).toBeGreaterThan(storage);
    expect(markup(<CodeProjectView page={page()} embeds data />)).not.toContain(
      `>${CODE_PROJECT_COPY.users}<`,
    );
  });

  it("shows no embed section while embeds are switched off", () => {
    const html = markup(<CodeProjectView page={page()} embeds={false} />);
    expect(html).toContain("Todos");
    expect(html).not.toContain(EMBED_PANEL_COPY.title);
    expect(html).not.toContain('role="tablist"');
  });
});
