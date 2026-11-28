import { type ArchetypeBuilder, page, type PlannedBlock, type PlannedPage, wants } from "../plan";

export const portfolio: ArchetypeBuilder = (ctx) => {
  const pages: PlannedPage[] = [page("home", "/", "Work")];
  const blocks: PlannedBlock[] = [
    { pageId: "home", type: "hero", variant: "minimal", slots: { motif: "orbit" } },
    { pageId: "home", type: "projects", variant: "cards", sample: true },
    { pageId: "home", type: "text", variant: "split" },
    { pageId: "home", type: "timeline", variant: "list", sample: true },
    {
      pageId: "home",
      type: wants(ctx, "booking") ? "booking-form" : "contact-form",
      id: "contact",
      variant: "split",
    },
  ];
  if (wants(ctx, "articles")) {
    pages.push(page("writing", "/writing", "Writing"));
    blocks.push(
      { pageId: "writing", type: "page-header", slots: { title: "Writing" } },
      { pageId: "writing", type: "articles", variant: "list", sample: true },
    );
  }
  return { pages, blocks };
};
