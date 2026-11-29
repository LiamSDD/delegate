import type { ProjectSpec } from "@delegate/studio";

export const STARTER_PROMPTS = [
  "Add a pricing section with three plans",
  "Add a contact form that saves each request",
  "Make the copy warmer",
  "Switch to a dark theme with more contrast",
] as const;

function hasBlock(spec: Pick<ProjectSpec, "pages">, words: readonly string[]): boolean {
  return spec.pages.some((page) =>
    page.blocks.some((block) => words.some((word) => block.type.includes(word))),
  );
}

export function followUps(spec: Pick<ProjectSpec, "pages"> | null, max = 3): string[] {
  if (spec === null) return STARTER_PROMPTS.slice(0, max);
  const ideas: string[] = [];
  if (!hasBlock(spec, ["form", "contact"])) ideas.push("Add a contact form");
  if (!hasBlock(spec, ["faq"])) ideas.push("Add a FAQ");
  if (!hasBlock(spec, ["pricing", "plan"])) ideas.push("Add pricing");
  if (!hasBlock(spec, ["testimonial", "proof", "quote", "logo"])) ideas.push("Add testimonials");
  if (spec.pages.length < 3) ideas.push("Add an About page");
  ideas.push("Make the copy warmer");
  ideas.push("Tighten mobile spacing");
  return ideas.slice(0, max);
}
