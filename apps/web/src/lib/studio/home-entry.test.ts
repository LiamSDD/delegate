import { STUDIO_COPY } from "@delegate/studio";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import HomePage from "@/app/page";
import ProjectsPage from "@/app/projects/page";
import StudioProjectPage from "@/app/studio/[projectId]/page";
import { GoalHome } from "@/components/goal-home";
import { MissionInput } from "@/components/mission-input";
import { nextActionsFor, studioBuildAction } from "@/components/run/next-actions";
import { isStudioEnabled, STUDIO } from "@/flags";
import type { CodeProjectPage } from "@/server/studio/code-project-page";

import { primaryLinks } from "@/components/app-shell/nav-model";

import { paletteCommands } from "../commands";

function paletteIds(studio: boolean): string[] {
  const navigation = primaryLinks(navItems({ studio })).map(({ href, label }) => ({ href, label }));
  return paletteCommands({ features: { studio }, navigation, settings: [] }, "/").map(
    (command) => command.id,
  );
}
import { detectMission } from "../detect-mission";
import { catalogueMissions, MISSIONS } from "../missions";
import { navItems } from "../nav";
import { studioPageMode } from "./page-mode";

interface PageFixtures {
  guest: { app: unknown; session: { userId: string; workspaceId: string } } | null;
  code: CodeProjectPage | null;
}

const pages = vi.hoisted((): PageFixtures => ({ guest: null, code: null }));

vi.mock("@/server/page-session", () => ({
  currentGuest: () => Promise.resolve(pages.guest),
}));

vi.mock("@/server/studio/code-project-page", () => ({
  findCodeProjectPage: (_app: unknown, _session: unknown, projectId: string) =>
    Promise.resolve(pages.code?.project.id === projectId ? pages.code : null),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("not found");
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  pages.guest = null;
  pages.code = null;
});

const PROJECT = "11111111-1111-4111-8111-111111111111";

const FLAGS_OFF = {
  enabled: false,
  sharing: false,
  aiGateway: false,
  codeTier: false,
  pullRequests: false,
  queueContinuation: false,
  fullStack: false,
  publicLinks: false,
  embeds: false,
  ownSandbox: false,
  hosting: false,
  hostedApps: false,
  attachments: false,
  projectData: false,
  integrations: false,
  appUsers: false,
  appStorage: false,
} as const;

describe("the shipped flags", () => {
  it("ships every Studio feature on", () => {
    expect(STUDIO).toEqual({
      enabled: true,
      sharing: true,
      aiGateway: true,
      codeTier: true,
      pullRequests: true,
      queueContinuation: true,
      fullStack: true,
      publicLinks: true,
      embeds: true,
      ownSandbox: true,
      hosting: true,
      hostedApps: true,
      attachments: true,
      projectData: true,
      integrations: true,
      appUsers: true,
      appStorage: true,
    });
  });

  it("lists Studio live in the catalogue, the nav and the palette", () => {
    expect(MISSIONS.map((mission) => mission.id)).toContain("studio");
    expect(navItems({ studio: true }).map((item) => item.href)).toContain("/studio");
    expect(paletteIds(true)).toContain("go:/studio");
  });

  it("shows the Build chip on the home input and the audit action", () => {
    expect(renderToString(createElement(MissionInput, { examples: [] }))).toContain(
      "a site to build",
    );
    expect(
      nextActionsFor("automation-audit", "https://acme.test", true, []).map((action) => action.id),
    ).toEqual(["studio-build-from-run"]);
  });

  it("renders the Studio builder as the home page", () => {
    vi.stubEnv("DELEGATE_STUDIO", "");
    vi.stubEnv("DELEGATE_FAKE_RUNNER", "1");
    expect(renderToString(HomePage())).toContain("Turn ideas into production work.");
  });
});

describe("with Studio off (kill switch)", () => {
  it("turns every feature off with DELEGATE_STUDIO=0, in production too", () => {
    for (const feature of Object.keys(STUDIO) as (keyof typeof STUDIO)[]) {
      expect(isStudioEnabled({ NODE_ENV: "production", DELEGATE_STUDIO: "0" }, feature)).toBe(
        false,
      );
    }
    expect(isStudioEnabled({ NODE_ENV: "production" }, "enabled", FLAGS_OFF)).toBe(false);
  });

  it("falls back to the goal page at home and renders the not-available page on /projects and on a workbench link", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "0");
    expect(HomePage().type).toBe(GoalHome);
    const list = renderToString(ProjectsPage());
    expect(list).toContain(STUDIO_COPY.notAvailable.title);
    expect(list).not.toContain("Turn ideas into production work.");
    const workbench = renderToString(
      await StudioProjectPage({
        params: Promise.resolve({ projectId: PROJECT }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(workbench).toContain(STUDIO_COPY.notAvailable.title);
  });

  it("has no Studio item in the nav, the palette or the catalogue", () => {
    expect(navItems({ studio: false }).map((item) => item.href)).not.toContain("/studio");
    expect(paletteIds(false)).not.toContain("go:/studio");
    expect(paletteIds(false)).not.toContain("go:/projects");
    expect(paletteIds(false)).not.toContain("new-project");
    expect(catalogueMissions(false).map((mission) => mission.id)).not.toContain("studio");
  });

  it("never shows the Build chip on the home input", () => {
    expect(detectMission("Build a landing page for my bakery", { studio: false })?.kind).toBe(
      "goal",
    );
    const html = renderToString(createElement(MissionInput, { examples: [], studio: false }));
    expect(html).not.toContain("a site to build");
    expect(html).not.toContain("Build in Studio");
  });

  it("offers no 'Build a site from this' action on a completed audit", () => {
    expect(nextActionsFor("automation-audit", "https://acme.test", true, [], false)).toEqual([]);
  });
});

describe("with Studio on", () => {
  it("lists Studio in the catalogue among the zero-setup missions, live", () => {
    const missions = catalogueMissions(true);
    const studio = missions.find((mission) => mission.id === "studio");
    expect(studio).toMatchObject({ group: "public-signal", live: true });
    const at = missions.findIndex((mission) => mission.id === "studio");
    expect(missions[at - 1]?.group).toBe("public-signal");
    expect(missions[at + 1]?.group).not.toBe("public-signal");
    expect(missions).toHaveLength(catalogueMissions(false).length + 1);
  });

  it("offers Go to Studio and New project in the palette", () => {
    expect(paletteIds(true)).toEqual(
      expect.arrayContaining(["go:/studio", "go:/projects", "new-project"]),
    );
  });

  it("offers 'Build a site from this' on completed audits and goal briefs only, with no facts", () => {
    const audit = studioBuildAction("automation-audit", true, true);
    expect(audit?.label).toBe("Build a site from this");
    expect(Object.keys(audit?.input ?? {})).toEqual(["brief"]);
    expect(studioBuildAction("custom-goal", true, true)).not.toBeNull();
    expect(studioBuildAction("custom-goal", false, true)).toBeNull();
    expect(studioBuildAction("company-xray", true, true)).toBeNull();
    expect(studioBuildAction("automation-audit", true, false)).toBeNull();
  });

  it("shows the hint for a site to build on the home input", () => {
    const html = renderToString(createElement(MissionInput, { examples: [], studio: true }));
    expect(html).toContain("a site to build");
  });

  it("chooses the page from the flag, the readiness of the parts and the fake runner", () => {
    expect(studioPageMode({ NODE_ENV: "production" }, true)).toBe("live");
    expect(studioPageMode({ NODE_ENV: "production", DELEGATE_STUDIO: "0" }, true)).toBe("off");
    expect(studioPageMode({ NODE_ENV: "development", DELEGATE_STUDIO: "1" }, false)).toBe(
      "building",
    );
    expect(studioPageMode({ NODE_ENV: "development", DELEGATE_STUDIO: "1" }, true)).toBe("live");
    expect(
      studioPageMode(
        { NODE_ENV: "development", DELEGATE_STUDIO: "1", DELEGATE_FAKE_RUNNER: "1" },
        false,
      ),
    ).toBe("live");
    expect(
      studioPageMode(
        { NODE_ENV: "production", DELEGATE_STUDIO: "1", DELEGATE_FAKE_RUNNER: "1" },
        false,
      ),
    ).toBe("building");
  });

  it("never lets the fake runner stand in for the parts in production", () => {
    expect(studioPageMode({ NODE_ENV: "production", DELEGATE_FAKE_RUNNER: "1" }, false)).toBe(
      "building",
    );
  });

  it("renders the Studio home and the workbench shell when the parts are ready", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "1");
    vi.stubEnv("DELEGATE_FAKE_RUNNER", "1");
    const list = renderToString(HomePage());
    expect(list).toContain("Turn ideas into production work.");
    expect(list).toContain("Use a CSV");
    const workbench = renderToString(
      await StudioProjectPage({
        params: Promise.resolve({ projectId: PROJECT }),
        searchParams: Promise.resolve({ version: "not-a-uuid" }),
      }),
    );
    expect(workbench).toContain("Loading the project");
  });

  it("renders a code project of the visitor's workspace in the code editor, at the same address", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "1");
    vi.stubEnv("DELEGATE_FAKE_RUNNER", "1");
    pages.guest = {
      app: {},
      session: { userId: PROJECT, workspaceId: "77777777-7777-4777-8777-777777777777" },
    };
    pages.code = {
      project: {
        id: PROJECT,
        workspaceId: "77777777-7777-4777-8777-777777777777",
        name: "Todos",
        templateId: "vite-react",
        headVersionId: null,
        activeRunId: null,
        expiresAt: null,
        createdAt: "2026-11-28T10:00:00.000Z",
      },
      head: null,
      embed: { kind: "static", versionId: null },
    };
    const code = renderToString(
      await StudioProjectPage({
        params: Promise.resolve({ projectId: PROJECT }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(code).toContain("Todos");
    expect(code.replace(/<!-- -->/g, "")).toContain("Code · Vite and React");
    expect(code).toContain("Loading the project");
    expect(code).toContain('href="/projects"');
  });
});
