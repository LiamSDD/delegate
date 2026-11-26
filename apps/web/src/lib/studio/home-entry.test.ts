import { STUDIO_COPY } from "@delegate/studio";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import StudioProjectPage from "@/app/studio/[projectId]/page";
import StudioPage from "@/app/studio/page";
import { MissionInput } from "@/components/mission-input";
import { nextActionsFor, studioBuildAction } from "@/components/run/next-actions";
import { STUDIO } from "@/flags";

import { COMMANDS, commandsFor } from "../commands";
import { detectMission } from "../detect-mission";
import { catalogueMissions, MISSIONS } from "../missions";
import { navItems } from "../nav";
import { studioPageMode } from "./page-mode";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
  notFound: () => {
    throw new Error("not found");
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

const PROJECT = "11111111-1111-4111-8111-111111111111";

describe("with Studio off (the shipped flags)", () => {
  it("keeps every STUDIO flag off", () => {
    expect(Object.values(STUDIO).every((flag) => !flag)).toBe(true);
  });

  it("renders the not-available page on /studio and on a workbench link", async () => {
    const list = renderToString(StudioPage());
    expect(list).toContain(STUDIO_COPY.notAvailable.title);
    expect(list).not.toContain("Describe it. Get a working site.");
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
    expect(commandsFor(COMMANDS, "/").map((command) => command.id)).not.toContain("go-studio");
    expect(commandsFor(COMMANDS, "/").map((command) => command.id)).not.toContain("new-project");
    expect(MISSIONS.map((mission) => mission.id)).not.toContain("studio");
  });

  it("never shows the Build chip on the home input", () => {
    expect(detectMission("Build a landing page for my bakery")?.kind).toBe("goal");
    const html = renderToString(createElement(MissionInput, { examples: [] }));
    expect(html).not.toContain("a site to build");
    expect(html).not.toContain("Build in Studio");
  });

  it("offers no 'Build a site from this' action on a completed audit", () => {
    expect(nextActionsFor("automation-audit", "https://acme.test", true, [])).toEqual([]);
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
    expect(missions).toHaveLength(MISSIONS.length + 1);
  });

  it("offers Go to Studio and New project in the palette", () => {
    const ids = commandsFor(COMMANDS, "/", { studio: true }).map((command) => command.id);
    expect(ids).toEqual(expect.arrayContaining(["go-studio", "new-project"]));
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
    expect(studioPageMode({ NODE_ENV: "production" }, true)).toBe("off");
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
    ).toBe("off");
  });

  it("renders the Studio home and the workbench shell when the parts are ready", async () => {
    vi.stubEnv("DELEGATE_STUDIO", "1");
    vi.stubEnv("DELEGATE_FAKE_RUNNER", "1");
    const list = renderToString(StudioPage());
    expect(list).toContain("Describe it. Get a working site.");
    expect(list).toContain("Use a CSV");
    const workbench = renderToString(
      await StudioProjectPage({
        params: Promise.resolve({ projectId: PROJECT }),
        searchParams: Promise.resolve({ version: "not-a-uuid" }),
      }),
    );
    expect(workbench).toContain("Loading the project");
  });
});
