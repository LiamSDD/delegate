import { describe, expect, it } from "vitest";

import { isBuildableStep } from "./buildable";

describe("isBuildableStep", () => {
  it("is true for an autopilot studio node and false for a research step", () => {
    expect(isBuildableStep("autopilot", { objective: "Studio build" }, "studio")).toBe(true);
    expect(isBuildableStep("autopilot", { objective: "Studio code" }, "studio-code")).toBe(true);
    expect(isBuildableStep("autopilot", { objective: "Goal brief" }, "custom-goal")).toBe(false);
    expect(isBuildableStep("autopilot", { objective: "Build a booking page" })).toBe(false);
  });

  it("follows the goal's build words for a custom goal", () => {
    expect(isBuildableStep("custom-goal", { objective: "Build a booking page for walk-ins" })).toBe(
      true,
    );
    expect(
      isBuildableStep("custom-goal", { objective: "Research competitors and their pricing" }),
    ).toBe(false);
  });

  it("is false for every other mission", () => {
    for (const mission of ["company-xray", "automation-audit", "repo-xray", "studio-code"])
      expect(isBuildableStep(mission, { objective: "Build a website" }, "studio"), mission).toBe(
        false,
      );
  });
});
