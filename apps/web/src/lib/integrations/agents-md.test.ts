import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { exportAgentsMd } from "@delegate/interop/export";
import { describe, expect, it } from "vitest";

import { AUTOPILOT_MISSION, RUNNABLE_MISSION_IDS } from "@/lib/m2-contract";

import { EXPORT_MISSIONS, exportContext, PUBLIC_SITE_ORIGIN } from "./export-context";

const ROOT_AGENTS_MD = fileURLToPath(new URL("../../../../../AGENTS.md", import.meta.url));

describe("the exports' context", () => {
  it("lists every runnable mission and Autopilot with their input rules", () => {
    expect(EXPORT_MISSIONS.map((mission) => mission.id)).toEqual([
      ...RUNNABLE_MISSION_IDS,
      AUTOPILOT_MISSION,
    ]);
    for (const mission of EXPORT_MISSIONS) {
      expect(mission.title.length, mission.id).toBeGreaterThan(0);
      expect(mission.description.length, mission.id).toBeGreaterThan(0);
    }
    expect(EXPORT_MISSIONS.find((mission) => mission.id === "autopilot")?.required).toEqual([
      "goal",
    ]);
  });

  it("AGENTS.md at the repo root equals exportAgentsMd(repoContext)", () => {
    expect(readFileSync(ROOT_AGENTS_MD, "utf8")).toBe(
      exportAgentsMd(exportContext(PUBLIC_SITE_ORIGIN)),
    );
  });
});
