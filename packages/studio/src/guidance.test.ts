import { describe, expect, it } from "vitest";

import { applySkills, composeGuidance, nextPromptMode, slashQuery } from "./guidance";

const SKILLS = [
  { name: "seo-basics", body: "Give every page a unique title.", triggers: ["search engines"] },
  { name: "tone", body: "Plain words, short sentences.", triggers: [] },
];

describe("skills in Studio prompts", () => {
  it("expands a slash skill and removes the token from the request", () => {
    const matched = applySkills("Add a pricing page /tone please", SKILLS);
    expect(matched.text).toBe("Add a pricing page please");
    expect(matched.skills).toEqual([
      { name: "tone", body: "Plain words, short sentences.", how: "slash" },
    ]);
  });

  it("applies a skill when one of its trigger words appears", () => {
    const matched = applySkills("Make it rank on search engines", SKILLS);
    expect(matched.skills.map((skill) => [skill.name, skill.how])).toEqual([
      ["seo-basics", "trigger"],
    ]);
  });

  it("leaves unknown slash words alone", () => {
    expect(applySkills("Use /unknown here", SKILLS)).toEqual({
      text: "Use /unknown here",
      skills: [],
    });
  });

  it("finds the slash query at the caret", () => {
    expect(slashQuery("Add /se", 7)).toBe("se");
    expect(slashQuery("http://x", 8)).toBeNull();
  });

  it("composes only the parts that were written", () => {
    expect(
      composeGuidance({ workspaceInstructions: " ", projectInstructions: "", skills: [] }),
    ).toBeUndefined();
    expect(
      composeGuidance({ workspaceInstructions: "A", projectInstructions: "", skills: [] }),
    ).toEqual({ workspace: "A" });
  });

  it("cycles build, chat and plan", () => {
    expect([nextPromptMode("build"), nextPromptMode("chat"), nextPromptMode("plan")]).toEqual([
      "chat",
      "plan",
      "build",
    ]);
  });
});
