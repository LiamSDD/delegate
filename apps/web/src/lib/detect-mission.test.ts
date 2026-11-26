import { describe, expect, it } from "vitest";

import { detectMission } from "./detect-mission";

describe("detectMission", () => {
  it("returns null for empty or whitespace input", () => {
    expect(detectMission("")).toBeNull();
    expect(detectMission("   \n ")).toBeNull();
  });

  it.each([
    ["stripe.com", "stripe.com", "https://stripe.com"],
    ["https://www.Linear.app/", "linear.app", "https://www.linear.app"],
    ["http://datadoghq.com/pricing", "datadoghq.com", "http://datadoghq.com/pricing"],
    ["  shop.example.co.uk  ", "shop.example.co.uk", "https://shop.example.co.uk"],
  ])("detects %s as a company URL", (input, target, url) => {
    const detected = detectMission(input);
    expect(detected).toEqual({
      kind: "company",
      label: "Company X-ray + AI Automation Audit",
      missionIds: ["company-xray", "automation-audit"],
      target,
      url,
    });
  });

  it.each([
    ["github.com/vercel/next.js", "vercel/next.js"],
    ["https://github.com/LiamSDD/delegate.git", "LiamSDD/delegate"],
    ["https://www.github.com/facebook/react/tree/main/packages", "facebook/react"],
    ["github.com/owner/repo?tab=readme", "owner/repo"],
  ])("detects %s as a repo", (input, target) => {
    expect(detectMission(input)).toEqual({
      kind: "repo",
      label: "Repo X-ray",
      missionIds: ["repo-xray"],
      target,
      url: `https://github.com/${target}`,
    });
  });

  it.each([
    "github.com",
    "github.com/vercel",
    "github.com/features/actions",
    "github.com/-bad/repo",
  ])("treats %s as GitHub the company, not a repo", (input) => {
    expect(detectMission(input)?.kind).toBe("company");
    expect(detectMission(input)?.target).toBe("github.com");
  });

  it.each([
    "Find the onboarding steps where trial users drop off",
    "audit stripe.com for support automation",
    "localhost:3000",
    "192.168.0.1",
    "ftp://example.com",
    "ops@example.com",
    "example",
    "stripe.com:8443",
  ])("treats %s as a custom goal", (input) => {
    const detected = detectMission(input);
    expect(detected?.kind).toBe("goal");
    expect(detected?.label).toBe("Custom goal");
    expect(detected?.missionIds).toEqual(["custom-goal"]);
    expect(detected?.target).toBe(input.trim());
  });

  it("collapses internal whitespace in goals", () => {
    expect(detectMission("compare   pricing\n pages")?.target).toBe("compare pricing pages");
  });
});

describe("the build kind (Studio)", () => {
  it.each([
    "Build a landing page for my dog-walking business in Leeds",
    "make me a website for our bakery",
    "Create a habit tracker with streaks",
    "A landing page for a yoga studio with class times",
    "An app that keeps a reading list",
    "a dashboard for monthly sales from a CSV",
    "docs for our public API",
    "Design a portfolio site for a photographer",
    "spin up a simple site for the conference",
  ])("detects %s as a build when Studio is on", (input) => {
    expect(detectMission(input, { studio: true })).toEqual({
      kind: "build",
      label: "Build",
      missionIds: ["studio"],
      target: input.trim(),
    });
  });

  it.each([
    "Map where our public docs contradict the pricing page",
    "Audit our website for support automation",
    "Find the onboarding steps where trial users drop off in the app",
    "Review the landing page copy of stripe.com",
    "Create a competitive analysis of three CRM vendors",
    "What should our dashboard KPIs be?",
  ])("keeps %s a goal", (input) => {
    expect(detectMission(input, { studio: true })?.kind).toBe("goal");
  });

  it("never detects a build while Studio is off, or for a URL", () => {
    expect(detectMission("Build a landing page for my bakery")?.kind).toBe("goal");
    expect(detectMission("Build a landing page for my bakery", { studio: false })?.kind).toBe(
      "goal",
    );
    expect(detectMission("stripe.com", { studio: true })?.kind).toBe("company");
  });
});
