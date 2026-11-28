import { ALL, block, SITES, slot } from "./define";
import { MOTIFS } from "./hero";

export const features = block({
  type: "features",
  family: "content",
  title: "Features or services",
  description: "Two to six short items, each a title and one sentence, with an optional icon.",
  variants: ["grid", "list", "columns"],
  slots: [
    slot.text("eyebrow", "Small line above the heading", 48, { required: false }),
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "items",
      "Items",
      [2, 6],
      [
        slot.text("title", "Title", 60),
        slot.longtext("body", "Sentence", 220),
        slot.icon("icon", "Icon"),
      ],
    ),
  ],
  satisfies: ["services", "about"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const text = block({
  type: "text",
  family: "content",
  title: "Text section",
  description:
    "A heading and a few paragraphs. A blank line starts a new paragraph; lines that start with '- ' become a list.",
  variants: ["plain", "narrow", "split"],
  slots: [
    slot.text("eyebrow", "Small line above the heading", 48, { required: false }),
    slot.text("heading", "Heading", 90),
    slot.longtext("body", "Text", 1_800),
  ],
  satisfies: ["about"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const steps = block({
  type: "steps",
  family: "content",
  title: "Steps",
  description: "How it works, in two to six numbered steps.",
  variants: ["numbered", "timeline"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "items",
      "Steps",
      [2, 6],
      [slot.text("title", "Step", 60), slot.longtext("body", "Explanation", 220)],
    ),
  ],
  satisfies: ["services"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const faq = block({
  type: "faq",
  family: "content",
  title: "Questions and answers",
  description: "Two to ten questions a visitor would ask, each with a short answer.",
  variants: ["accordion", "list"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.list(
      "items",
      "Questions",
      [2, 10],
      [slot.text("question", "Question", 140), slot.longtext("answer", "Answer", 600)],
    ),
  ],
  satisfies: ["faq"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
});

export const ctaBand = block({
  type: "cta-band",
  family: "content",
  title: "Call to action",
  description: "A short closing invitation with one button.",
  variants: ["band", "card", "split"],
  slots: [
    slot.text("heading", "Heading", 90),
    slot.longtext("body", "Sentence", 240, { required: false }),
    slot.text("ctaLabel", "Button label", 32, { fallback: "Get in touch" }),
    slot.link("ctaHref", "Button target"),
  ],
  satisfies: [],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 2,
});

export const split = block({
  type: "split",
  family: "content",
  title: "Text beside an illustration",
  description: "A heading, a paragraph and up to five points beside a drawn illustration.",
  variants: ["left", "right"],
  slots: [
    slot.text("eyebrow", "Small line above the heading", 48, { required: false }),
    slot.text("heading", "Heading", 90),
    slot.longtext("body", "Text", 700),
    slot.list("points", "Points", [0, 5], [slot.text("text", "Point", 120)], { required: false }),
    slot.choice("motif", "Illustration", MOTIFS, { required: false, by: "code", fallback: "grid" }),
  ],
  satisfies: ["about", "services"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const projects = block({
  type: "projects",
  family: "content",
  title: "Projects",
  description: "Pieces of work, each with a title, a summary, a short line of detail and tags.",
  variants: ["cards", "list"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "items",
      "Projects",
      [1, 8],
      [
        slot.text("title", "Title", 70),
        slot.longtext("summary", "Summary", 260),
        slot.text("meta", "Role or year", 60, { required: false }),
        slot.text("tags", "Tags, separated by commas", 90, { required: false }),
        slot.link("href", "Link", { required: false }),
      ],
    ),
  ],
  satisfies: ["gallery"],
  archetypes: ["portfolio", "business", "landing", "directory"],
  interactive: false,
  mayBeSample: true,
});

export const team = block({
  type: "team",
  family: "content",
  title: "Team",
  description: "The people behind the project. Marked as sample content until the owner confirms.",
  variants: ["grid", "list"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "members",
      "People",
      [1, 12],
      [
        slot.text("name", "Name", 60),
        slot.text("role", "Role", 60),
        slot.longtext("bio", "Short bio", 220, { required: false }),
      ],
    ),
  ],
  satisfies: ["team"],
  archetypes: SITES,
  interactive: false,
  mayBeSample: true,
});

export const contactDetails = block({
  type: "contact-details",
  family: "content",
  title: "Contact details",
  description:
    "How to reach the owner: e-mail, phone, area and hours, only as the owner gave them.",
  variants: ["columns", "card"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.link("email", "E-mail address", { required: false }),
    slot.link("phone", "Phone number", { required: false }),
    slot.text("area", "Area or address", 160, { required: false, by: "code" }),
    slot.list(
      "hours",
      "Opening hours",
      [0, 7],
      [slot.text("day", "Day", 30, { by: "code" }), slot.text("time", "Hours", 40, { by: "code" })],
      { required: false, by: "code" },
    ),
  ],
  satisfies: ["contact"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const timeline = block({
  type: "timeline",
  family: "content",
  title: "Timeline",
  description:
    "Experience or milestones in order, each with a period, a title and a line of detail.",
  variants: ["list", "compact"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.list(
      "items",
      "Entries",
      [1, 10],
      [
        slot.text("period", "Period", 40),
        slot.text("title", "Title", 80),
        slot.text("org", "Place or organisation", 80, { required: false }),
        slot.longtext("body", "Detail", 260, { required: false }),
      ],
    ),
  ],
  satisfies: ["about"],
  archetypes: ["portfolio", "business", "landing", "docs"],
  interactive: false,
  mayBeSample: true,
});

export const articles = block({
  type: "articles",
  family: "content",
  title: "Articles",
  description: "A list of posts or notes, each with a title, a date and a summary.",
  variants: ["list", "cards"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.list(
      "items",
      "Articles",
      [1, 12],
      [
        slot.text("title", "Title", 100),
        slot.text("date", "Date", 30, { required: false }),
        slot.longtext("summary", "Summary", 260),
        slot.link("href", "Link", { required: false }),
      ],
    ),
  ],
  satisfies: ["articles"],
  archetypes: ["portfolio", "business", "landing", "docs", "directory"],
  interactive: false,
  mayBeSample: true,
});

export const CONTENT_BLOCKS = [
  features,
  text,
  steps,
  faq,
  ctaBand,
  split,
  projects,
  team,
  contactDetails,
  timeline,
  articles,
];
