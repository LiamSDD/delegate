import type { ProjectSpec } from "@delegate/studio";
import { describe, expect, it } from "vitest";

import { followUps, STARTER_PROMPTS } from "./follow-ups";

function spec(types: string[], pages = 1): Pick<ProjectSpec, "pages"> {
  return {
    pages: Array.from({ length: pages }, (_, index) => ({
      id: `p${String(index)}`,
      path: index === 0 ? "/" : `/p${String(index)}`,
      title: `Page ${String(index)}`,
      showInNav: true,
      blocks: types.map((type, at) => ({
        id: `b${String(at)}`,
        type,
        slots: {},
        source: "model" as const,
      })),
    })),
  };
}

describe("followUps", () => {
  it("starts with the starter prompts when there is no spec yet", () => {
    expect(followUps(null)).toEqual(STARTER_PROMPTS.slice(0, 3));
  });

  it("only suggests what the project does not have yet", () => {
    const ideas = followUps(spec(["hero", "contact-form", "faq"]), 5);
    expect(ideas).not.toContain("Add a contact form");
    expect(ideas).not.toContain("Add a FAQ");
    expect(ideas[0]).toBe("Add pricing");
  });

  it("caps the list and always has something to offer", () => {
    const full = spec(["hero", "form", "faq", "pricing", "testimonials"], 4);
    const ideas = followUps(full, 3);
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas.length).toBeLessThanOrEqual(3);
  });
});
