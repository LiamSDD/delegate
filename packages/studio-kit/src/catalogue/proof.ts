import { block, slot } from "./define";

const PROOF_ARCHETYPES = ["landing", "business", "portfolio", "directory"] as const;

export const testimonials = block({
  type: "testimonials",
  family: "proof",
  title: "Testimonials",
  description:
    "Quotes from customers. Marked as sample content until the owner replaces them with real ones.",
  variants: ["cards", "single", "wall"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.list(
      "items",
      "Quotes",
      [1, 6],
      [
        slot.longtext("quote", "Quote", 300),
        slot.text("name", "Name", 60),
        slot.text("detail", "Detail, such as a town or a role", 60, { required: false }),
      ],
    ),
  ],
  satisfies: ["testimonials"],
  archetypes: [...PROOF_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
  maxPerPage: 1,
});

export const logos = block({
  type: "logos",
  family: "proof",
  title: "Clients",
  description: "Names of clients or partners set as type. Sample content until the owner confirms.",
  variants: ["row", "grid"],
  slots: [
    slot.text("heading", "Heading", 70, { required: false }),
    slot.list("names", "Names", [2, 10], [slot.text("name", "Name", 40)]),
  ],
  satisfies: ["testimonials"],
  archetypes: [...PROOF_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
  maxPerPage: 1,
});

export const stats = block({
  type: "stats",
  family: "proof",
  title: "Figures",
  description:
    "Two to four figures with a label. Sample content until the owner gives real numbers.",
  variants: ["row", "cards"],
  slots: [
    slot.text("heading", "Heading", 70, { required: false }),
    slot.list(
      "items",
      "Figures",
      [2, 4],
      [
        slot.text("value", "Figure", 16),
        slot.text("label", "Label", 60),
        slot.text("note", "Note", 90, { required: false }),
      ],
    ),
  ],
  satisfies: [],
  archetypes: [...PROOF_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
  maxPerPage: 2,
});

export const PROOF_BLOCKS = [testimonials, logos, stats];
