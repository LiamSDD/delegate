import { type ArchetypeBuilder, formFor, page, type PlannedBlock, wants } from "../plan";

export const business: ArchetypeBuilder = (ctx) => {
  const form = formFor(ctx) === "signup" ? "contact-form" : formFor(ctx);
  const blocks: PlannedBlock[] = [
    { pageId: "home", type: "hero", variant: "split", slots: { motif: "blocks" } },
    { pageId: "home", type: "features", variant: "columns", slots: { heading: "What we do" } },
  ];
  if (wants(ctx, "testimonials"))
    blocks.push({ pageId: "home", type: "testimonials", variant: "cards", sample: true });
  if (wants(ctx, "gallery"))
    blocks.push({ pageId: "home", type: "projects", variant: "cards", sample: true });
  blocks.push({ pageId: "home", type: "cta-band", variant: "band" });
  blocks.push(
    { pageId: "services", type: "page-header", slots: { title: "Services and prices" } },
    {
      pageId: "services",
      type: "price-list",
      variant: "list",
      sample: ctx.words.prices.length === 0,
    },
  );
  if (wants(ctx, "booking"))
    blocks.push({ pageId: "services", type: "steps", variant: "numbered" });
  blocks.push({ pageId: "services", type: "faq", variant: "accordion" });
  blocks.push(
    { pageId: "about", type: "page-header", slots: { title: "About" } },
    { pageId: "about", type: "text", variant: "narrow" },
  );
  if (wants(ctx, "team"))
    blocks.push({ pageId: "about", type: "team", variant: "grid", sample: true });
  blocks.push(
    { pageId: "contact", type: "page-header", slots: { title: "Contact" } },
    {
      pageId: "contact",
      type: form,
      id: form === "booking-form" ? "booking" : "message",
      variant: "split",
    },
    { pageId: "contact", type: "contact-details", variant: "card" },
  );
  if (wants(ctx, "articles"))
    blocks.push({ pageId: "about", type: "articles", variant: "list", sample: true });
  return {
    pages: [
      page("home", "/", "Home"),
      page("services", "/services", "Services"),
      page("about", "/about", "About"),
      page("contact", "/contact", "Contact"),
    ],
    blocks,
  };
};
