import { ALL, block, slot } from "./define";

export const footer = block({
  type: "footer",
  family: "footer",
  title: "Footer",
  description:
    "The bottom of the page: a short note, links and small print. Without it, a page ends with the site name and its pages.",
  variants: ["simple", "columns"],
  slots: [
    slot.longtext("note", "Short note", 260, { required: false }),
    slot.list(
      "links",
      "Links",
      [0, 8],
      [slot.text("label", "Label", 40, { by: "code" }), slot.link("href", "Target")],
      { required: false, by: "code" },
    ),
    slot.text("smallprint", "Small print", 160, { required: false }),
  ],
  satisfies: [],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const FOOTER_BLOCKS = [footer];
