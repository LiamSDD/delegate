import { describe, expect, it } from "vitest";

import { detectMission } from "./detect-mission";
import { runLabelFor, runRequestFor, startStudioBuild } from "./run-request";
import { runTarget } from "./runs/target";

describe("the build kind", () => {
  it("is labelled Build and posts to the Studio projects endpoint, not /api/runs", async () => {
    const build = detectMission("Build a site for my bakery", { studio: true });
    if (build?.kind !== "build") throw new Error("expected a build");
    expect(runLabelFor(build, { companyMission: "automation-audit" })).toBe("Build");
    const calls: { path: string; body: unknown }[] = [];
    const result = await startStudioBuild(build, (path, init) => {
      calls.push({ path, body: JSON.parse(init?.body as string) });
      return Promise.resolve(
        Response.json(
          { error: { code: "not_implemented", message: "Not built yet." } },
          { status: 501 },
        ),
      );
    });
    expect(calls).toEqual([
      { path: "/api/studio/projects", body: { brief: "Build a site for my bakery" } },
    ]);
    expect(result).toEqual({
      ok: false,
      code: "not_implemented",
      message: "Not built yet.",
      retryAfterSeconds: null,
    });
  });
});

function detect(text: string) {
  const detected = detectMission(text);
  if (detected === null) throw new Error("nothing detected");
  return detected;
}

describe("runRequestFor", () => {
  it("turns free text into a live custom-goal run", () => {
    const detected = detect("  I want to achieve nike's marketing and agentic work ");
    expect(detected.kind).toBe("goal");
    expect(runRequestFor(detected, { companyMission: "automation-audit" })).toEqual({
      missionId: "custom-goal",
      input: { goal: "I want to achieve nike's marketing and agentic work" },
    });
    expect(runLabelFor(detected, { companyMission: "automation-audit" })).toBe("Run goal");
  });

  it("keeps company URLs on the chosen company mission with an optional department", () => {
    const detected = detect("stripe.com");
    expect(
      runRequestFor(detected, { companyMission: "automation-audit", department: " Support " }),
    ).toEqual({
      missionId: "automation-audit",
      input: { url: "https://stripe.com", department: "Support" },
    });
    expect(runRequestFor(detected, { companyMission: "company-xray", department: "x" })).toEqual({
      missionId: "company-xray",
      input: { url: "https://stripe.com" },
    });
    expect(runLabelFor(detected, { companyMission: "company-xray" })).toBe("Run X-ray");
  });

  it("routes GitHub URLs to Repo X-ray, keeping a tree ref from the raw input", () => {
    const raw = "https://github.com/vercel/next.js/tree/canary";
    const detected = detect(raw);
    expect(runRequestFor(detected, { companyMission: "automation-audit", rawInput: raw })).toEqual({
      missionId: "repo-xray",
      input: { url: raw },
    });
    expect(runRequestFor(detected, { companyMission: "automation-audit" })).toEqual({
      missionId: "repo-xray",
      input: { url: "https://github.com/vercel/next.js" },
    });
    expect(runLabelFor(detected, { companyMission: "automation-audit" })).toBe("Run Repo X-ray");
  });

  it("caps very long goals at the runtime limit", () => {
    const request = runRequestFor(detect(`grow ${"a".repeat(1500)}`), {
      companyMission: "automation-audit",
    });
    expect(request.input.goal?.length).toBe(900);
  });
});

describe("runTarget", () => {
  it("labels runs by host, else by a shortened goal", () => {
    expect(runTarget({ url: "https://www.acme.com/" })).toBe("acme.com");
    expect(runTarget({ goal: "Cut  support\nbacklog" })).toBe("Cut support backlog");
    expect(runTarget({ goal: "x".repeat(80) })).toHaveLength(60);
    expect(runTarget({})).toBeNull();
  });
});

describe("Autopilot choice", () => {
  it("turns a goal into an Autopilot run only when chosen, and leaves URLs on their missions", () => {
    const goal = detect("Cut the support backlog for our team");
    expect(runRequestFor(goal, { companyMission: "automation-audit", autopilot: true })).toEqual({
      missionId: "autopilot",
      input: { goal: "Cut the support backlog for our team" },
    });
    expect(runLabelFor(goal, { companyMission: "automation-audit", autopilot: true })).toBe(
      "Run Autopilot",
    );
    const company = detect("stripe.com");
    expect(
      runRequestFor(company, { companyMission: "company-xray", autopilot: true }).missionId,
    ).toBe("company-xray");
  });
});
