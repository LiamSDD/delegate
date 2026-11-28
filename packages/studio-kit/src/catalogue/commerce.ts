import { block, slot } from "./define";

const COMMERCE_ARCHETYPES = ["landing", "business", "portfolio", "directory"] as const;

export const pricing = block({
  type: "pricing",
  family: "commerce",
  title: "Pricing plans",
  description:
    "One to four plans with a price and what is included. Prices the owner did not give are sample content.",
  variants: ["columns", "stacked"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "tiers",
      "Plans",
      [1, 4],
      [
        slot.text("name", "Plan name", 40),
        slot.text("price", "Price", 20),
        slot.text("period", "Period, such as per month", 24, { required: false }),
        slot.longtext("description", "Who it is for", 180, { required: false }),
        slot.longtext("features", "What is included, one per line", 480, { required: false }),
        slot.boolean("highlight", "Highlight this plan"),
      ],
    ),
    slot.text("ctaLabel", "Button label", 32, { required: false, fallback: "Get in touch" }),
    slot.link("ctaHref", "Button target", { required: false }),
    slot.text("note", "Small print", 160, { required: false }),
  ],
  satisfies: ["pricing"],
  archetypes: [...COMMERCE_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
  maxPerPage: 1,
});

export const priceList = block({
  type: "price-list",
  family: "commerce",
  title: "Price list",
  description: "Services or products with a price and an optional duration, like a menu.",
  variants: ["list", "columns"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "items",
      "Items",
      [1, 12],
      [
        slot.text("name", "Name", 60),
        slot.longtext("description", "Description", 180, { required: false }),
        slot.text("price", "Price", 20),
        slot.text("duration", "Duration", 30, { required: false }),
      ],
    ),
    slot.text("note", "Small print", 160, { required: false }),
  ],
  satisfies: ["pricing", "services"],
  archetypes: [...COMMERCE_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
});

export const COMMERCE_BLOCKS = [pricing, priceList];
