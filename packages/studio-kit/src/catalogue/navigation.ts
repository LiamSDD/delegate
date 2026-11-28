import { block, slot } from "./define";

export const sectionNav = block({
  type: "section-nav",
  family: "navigation",
  title: "On this page",
  description: "A short row of jump links to sections further down the same page.",
  variants: ["pills", "list"],
  slots: [
    slot.text("heading", "Heading", 40, { required: false, fallback: "On this page" }),
    slot.list(
      "items",
      "Links",
      [2, 8],
      [slot.text("label", "Label", 40, { by: "code" }), slot.link("target", "Target")],
      { by: "code" },
    ),
  ],
  satisfies: ["multi-page"],
  archetypes: ["landing", "business", "portfolio", "docs", "directory", "intake"],
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const NAVIGATION_BLOCKS = [sectionNav];
