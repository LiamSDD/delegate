import { ALL, block, slot } from "./define";

export const MOTIFS = ["rings", "grid", "waves", "steps", "orbit", "blocks"];

export const hero = block({
  type: "hero",
  family: "hero",
  title: "Hero",
  description:
    "Opening section with a headline, one supporting sentence and up to two calls to action.",
  variants: ["split", "centered", "minimal"],
  slots: [
    slot.text("eyebrow", "Small line above the headline", 48, { required: false }),
    slot.text("headline", "Headline", 90),
    slot.longtext("subline", "Supporting sentence", 260, { required: false }),
    slot.text("ctaLabel", "Button label", 32, { required: false, fallback: "Get in touch" }),
    slot.link("ctaHref", "Button target", { required: false }),
    slot.text("secondaryLabel", "Second button label", 32, { required: false }),
    slot.link("secondaryHref", "Second button target", { required: false }),
    slot.choice("motif", "Illustration", MOTIFS, {
      required: false,
      by: "code",
      fallback: "rings",
    }),
  ],
  satisfies: ["hero"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const pageHeader = block({
  type: "page-header",
  family: "hero",
  title: "Page header",
  description: "The title of an inner page or an app screen, with a short introduction.",
  variants: ["plain", "band"],
  slots: [
    slot.text("eyebrow", "Small line above the title", 48, { required: false }),
    slot.text("title", "Title", 80),
    slot.longtext("intro", "Introduction", 320, { required: false }),
  ],
  satisfies: ["hero"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const announcement = block({
  type: "announcement",
  family: "hero",
  title: "Announcement",
  description: "One line of news at the top of a page, with an optional link.",
  variants: ["bar", "card"],
  slots: [
    slot.text("text", "Announcement", 140),
    slot.text("linkLabel", "Link label", 32, { required: false }),
    slot.link("linkHref", "Link target", { required: false }),
  ],
  satisfies: [],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
  maxPerPage: 1,
});

export const HERO_BLOCKS = [hero, pageHeader, announcement];
